import { getSupabase } from "../lib/supabase.js";
import { getUser } from "./authService.js";
import {
  appIsForeground,
  ensureNotifyPermission,
  notificationPermission,
  showAppNotification,
} from "../lib/appNotify.js";
import { showInAppToast } from "../lib/inAppToast.js";
import { parseGifMessage } from "../lib/giphy.js";
import { parseShareMessage } from "../lib/shareMessage.js";
import {
  acceptWatchInvite,
  declineWatchInvite,
} from "./watchInviteService.js";
import {
  acceptIncomingCall,
  declineIncomingCall,
} from "./callService.js";
import { linkTo } from "../router/index.js";

export const ACTIVITY_NOTICE_EVENT = "lantaw:activity-notice";

let myId = null;
let channel = null;
let mentionChannel = null;
let swBound = false;
const recentTags = new Map();

function emitActivityNotice(detail = {}) {
  try {
    window.dispatchEvent(
      new CustomEvent(ACTIVITY_NOTICE_EVENT, { detail: detail || {} })
    );
  } catch {
    /* ignore */
  }
  import("./friendsService.js")
    .then((m) => m.notifyFriendsBadge?.())
    .catch(() => {});
}

function commentMentionsMe(body, userId) {
  if (!body || !userId) return false;
  return String(body).includes(`](${userId})`);
}

function mentionPreview(body) {
  return String(body || "")
    .replace(/@\[([^\]]+)\]\([0-9a-f-]{36}\)/gi, "@$1")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 90);
}

function rememberTag(tag, ms = 45_000) {
  if (!tag) return false;
  const now = Date.now();
  const prev = recentTags.get(tag) || 0;
  if (now - prev < ms) return true;
  recentTags.set(tag, now);
  if (recentTags.size > 80) {
    for (const [k, t] of recentTags) {
      if (now - t > ms) recentTags.delete(k);
    }
  }
  return false;
}

function hashPath() {
  return (location.hash.replace(/^#/, "") || "/").split("?")[0];
}

function activeChatId() {
  if (hashPath() !== "/friends") return null;
  const qs = (location.hash.replace(/^#/, "") || "").split("?")[1] || "";
  return new URLSearchParams(qs).get("chat") || null;
}

function previewBody(body) {
  let raw = String(body || "");
  if (/^\[reply\]/i.test(raw)) {
    const nl = raw.indexOf("\n");
    raw = nl >= 0 ? raw.slice(nl + 1) : raw;
  }
  if (parseGifMessage(raw)) return "Sent a GIF";
  const share = parseShareMessage(raw);
  if (share) return `Shared ${share.title || "a title"}`;
  const text = raw.replace(/\s+/g, " ").trim();
  if (!text) return "New message";
  return text.length > 90 ? `${text.slice(0, 89)}…` : text;
}

async function profileCard(userId) {
  if (!userId) return { name: "Friend", avatar: null };
  try {
    const { data } = await getSupabase()
      .from("profiles")
      .select("display_name, email, avatar_url")
      .eq("id", userId)
      .maybeSingle();
    return {
      name: data?.display_name || data?.email || "Friend",
      avatar: data?.avatar_url || null,
    };
  } catch {
    return { name: "Friend", avatar: null };
  }
}

async function profileName(userId) {
  const card = await profileCard(userId);
  return card.name;
}

function goHash(url) {
  if (!url) {
    location.hash = linkTo("/friends");
    return;
  }
  const raw = String(url);
  if (raw.startsWith("#")) {
    location.hash = raw;
    return;
  }
  if (raw.startsWith("/")) {
    location.hash = `#${raw}`;
    return;
  }
  location.hash = linkTo("/friends");
}

/** Open/focus the app and run Accept / Decline from the notification. */
function bindServiceWorkerActions() {
  if (swBound || !("serviceWorker" in navigator)) return;
  swBound = true;
  navigator.serviceWorker.addEventListener("message", (event) => {
    const msg = event.data;
    if (msg?.type === "lantaw-push-resubscribe") {
      import("./pushService.js")
        .then((m) => m.ensurePushSubscription())
        .catch(() => {});
      return;
    }
    if (!msg || msg.type !== "lantaw-notify-action") return;
    const { action, data } = msg;
    const kind = data?.kind;

    if (action === "accept-watch") {
      acceptWatchInvite(data?.partyId || null).catch(() => {});
      return;
    }
    if (action === "decline-watch") {
      declineWatchInvite(data?.partyId || null).catch(() => {});
      return;
    }
    if (action === "accept-call") {
      acceptIncomingCall().catch(() => {});
      return;
    }
    if (action === "decline-call") {
      declineIncomingCall().catch(() => {});
      return;
    }

    if (data?.chatId) {
      location.hash = linkTo(
        `/friends?chat=${encodeURIComponent(data.chatId)}`
      );
      return;
    }
    goHash(data?.url);
  });
}

export async function notifyFriendRequest({ fromId, friendshipId }) {
  const tag = `fr-${friendshipId || fromId}`;
  if (rememberTag(tag, 120_000)) return;
  const { name, avatar } = await profileCard(fromId);
  const body = `${name} sent you a friend request`;
  if (document.visibilityState === "visible") {
    showInAppToast({
      title: "Friend request",
      body,
      avatarUrl: avatar,
      onClick: () => {
        location.hash = linkTo("/friends");
      },
    });
  }
  if (!appIsForeground()) {
    await showAppNotification({
      kind: "friend",
      title: "Friend request",
      body,
      tag,
      url: "#/friends",
      force: true,
    });
  }
}

export async function notifyChatMessage({ friendshipId, senderId, body, messageId }) {
  if (!friendshipId || senderId === myId) return;
  if (activeChatId() === friendshipId && document.visibilityState === "visible") {
    return;
  }
  const tag = `chat-${messageId || `${friendshipId}-${body?.slice?.(0, 24) || ""}`}`;
  if (rememberTag(tag, 20_000)) return;
  const { name, avatar } = await profileCard(senderId);
  const preview = previewBody(body);
  const chatUrl = `#/friends?chat=${encodeURIComponent(friendshipId)}`;
  const openChat = () => {
    location.hash = linkTo(
      `/friends?chat=${encodeURIComponent(friendshipId)}`
    );
  };

  // App open → banner at the top (Messenger-style). Background → OS alert.
  if (document.visibilityState === "visible") {
    showInAppToast({
      title: name,
      body: preview,
      avatarUrl: avatar,
      onClick: openChat,
    });
  }
  if (!appIsForeground()) {
    await showAppNotification({
      kind: "chat",
      title: name,
      body: preview,
      tag: `chat-${friendshipId}`,
      url: chatUrl,
      iconUrl: avatar,
      data: { chatId: friendshipId },
      requireInteraction: true,
      force: true,
    });
  }
}

export async function notifyMention({
  commentId,
  fromId,
  authorName,
  authorAvatar,
  body,
  mediaType,
  tmdbId,
}) {
  if (!fromId || fromId === myId) return;
  if (!commentMentionsMe(body, myId)) return;

  const tag = `mention-${commentId || `${fromId}-${tmdbId}`}`;
  if (rememberTag(tag, 30_000)) return;

  const path =
    mediaType === "tv" ? `/tv/${tmdbId}` : `/movie/${tmdbId}`;
  const card = await profileCard(fromId);
  const name = authorName || card.name || "Friend";
  const avatar = authorAvatar || card.avatar || null;
  const preview = mentionPreview(body) || "mentioned you in a comment";
  const openTitle = () => {
    location.hash = linkTo(path);
  };

  if (document.visibilityState === "visible") {
    showInAppToast({
      title: name,
      body: `mentioned you · ${preview}`,
      avatarUrl: avatar,
      onClick: openTitle,
    });
  }
  if (!appIsForeground()) {
    await showAppNotification({
      kind: "mention",
      title: `${name} mentioned you`,
      body: preview,
      tag,
      url: `#${path}`,
      force: true,
    });
  }

  emitActivityNotice({
    kind: "mention",
    commentId,
    fromId,
    href: path,
  });
}

export async function notifyWatchInvite({ partyId, hostName, title, poster }) {
  if (!partyId) return;
  const tag = `wt-${partyId}`;
  if (rememberTag(tag, 60_000)) return;
  await showAppNotification({
    kind: "watch",
    title: "Watch together",
    body: `${hostName || "Friend"} invited you to ${title || "a title"}`,
    tag,
    url: "#/friends",
    requireInteraction: true,
    actions: [
      { action: "accept-watch", title: "Accept" },
      { action: "decline-watch", title: "Decline" },
    ],
    data: { partyId, poster: poster || null },
  });
}

export async function notifyVideoCall({ friendshipId, peerName }) {
  const tag = `call-${friendshipId || "incoming"}`;
  if (rememberTag(tag, 8_000)) return;
  await showAppNotification({
    kind: "call",
    title: "Incoming video call",
    body: `${peerName || "Friend"} is calling…`,
    tag,
    url: "#/friends",
    requireInteraction: true,
    actions: [
      { action: "accept-call", title: "Accept" },
      { action: "decline-call", title: "Decline" },
    ],
    data: { friendshipId },
  });
}

export async function startNotifyInbox() {
  bindServiceWorkerActions();
  const user = await getUser();
  if (!user) {
    await stopNotifyInbox();
    return;
  }

  if (notificationPermission() === "granted") {
    import("./pushService.js")
      .then((m) => m.ensurePushSubscription())
      .catch(() => {});
  }

  if (channel && myId === user.id) return;

  await stopNotifyInbox();
  myId = user.id;
  bindServiceWorkerActions();

  const sb = getSupabase();
  channel = sb
    .channel(`lantaw-notify:${user.id}`)
    .on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "friendships" },
      (payload) => {
        const row = payload?.new;
        if (!row || row.addressee_id !== myId) return;
        if (row.status !== "pending") return;
        notifyFriendRequest({
          fromId: row.requester_id,
          friendshipId: row.id,
        }).catch(() => {});
      }
    )
    .on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "friend_messages" },
      (payload) => {
        const row = payload?.new;
        if (!row || row.sender_id === myId) return;
        notifyChatMessage({
          friendshipId: row.friendship_id,
          senderId: row.sender_id,
          body: row.body,
          messageId: row.id,
        }).catch(() => {});
      }
    )
    .on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "title_comments" },
      (payload) => {
        const row = payload?.new;
        if (!row || row.user_id === myId) return;
        if (!commentMentionsMe(row.body, myId)) return;
        notifyMention({
          commentId: row.id,
          fromId: row.user_id,
          authorName: row.author_name,
          authorAvatar: row.author_avatar,
          body: row.body,
          mediaType: row.media_type,
          tmdbId: row.tmdb_id,
        }).catch(() => {});
      }
    )
    .subscribe();

  mentionChannel = sb
    .channel(`lantaw-mention:${user.id}`)
    .on("broadcast", { event: "mention" }, ({ payload }) => {
      const row = payload || {};
      notifyMention({
        commentId: row.commentId,
        fromId: row.fromId,
        authorName: row.authorName,
        authorAvatar: row.authorAvatar,
        body: row.body,
        mediaType: row.mediaType,
        tmdbId: row.tmdbId,
      }).catch(() => {});
    })
    .subscribe();
}

export async function stopNotifyInbox() {
  if (channel) {
    try {
      await getSupabase().removeChannel(channel);
    } catch {
      /* ignore */
    }
  }
  if (mentionChannel) {
    try {
      await getSupabase().removeChannel(mentionChannel);
    } catch {
      /* ignore */
    }
  }
  channel = null;
  mentionChannel = null;
  myId = null;
}

/** Enable Chrome notifications from Settings / Friends (incl. closed-app push). */
export async function enableNotifications() {
  const perm = await ensureNotifyPermission();
  if (perm === "granted") {
    await startNotifyInbox();
    try {
      const { ensurePushSubscription } = await import("./pushService.js");
      await ensurePushSubscription();
    } catch {
      /* push optional until VAPID + edge function are set */
    }
  }
  return perm;
}

export { notificationPermission };
