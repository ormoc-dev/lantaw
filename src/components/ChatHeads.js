import { getSession, onAuthChange } from "../services/authService.js";
import {
  FRIENDS_BADGE_EVENT,
  getFriendsActivityCounts,
  listChatPreviews,
  listFriendships,
  subscribeFriendsActivity,
} from "../services/friendsService.js";
import { isUserOnline, onPresenceChange } from "../services/presenceService.js";
import { showConfirm } from "../lib/appModal.js";
import { enableNotifications } from "../services/notifyService.js";
import {
  CHAT_HEADS_PREF_EVENT,
  chatHeadsAsked,
  chatHeadsEnabled,
  chatHeadsGranted,
  grantChatHeads,
  markChatHeadsAsked,
  setChatHeadsEnabled,
} from "../lib/chatHeadPrefs.js";

const MAX_HEADS = 4;
const RECENTS_KEY = "lantaw-chat-head-recents";
const DISMISS_KEY = "lantaw-chat-head-dismissed";
const POS_KEY = "lantaw-chat-head-pos";
const DRAG_THRESHOLD = 8;
const HEAD_SIZE = 56;

function escapeHtml(str = "") {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function hashPath() {
  return (location.hash.replace(/^#/, "") || "/").split("?")[0];
}

function hashChatId() {
  if (hashPath() !== "/friends") return null;
  const qs = (location.hash.replace(/^#/, "") || "").split("?")[1] || "";
  return new URLSearchParams(qs).get("chat") || null;
}

function readJson(key, fallback) {
  try {
    const local = localStorage.getItem(key);
    if (local) {
      const data = JSON.parse(local);
      return data ?? fallback;
    }
    const session = sessionStorage.getItem(key);
    if (!session) return fallback;
    const data = JSON.parse(session);
    if (data != null) {
      try {
        localStorage.setItem(key, session);
      } catch {
        /* ignore */
      }
    }
    return data ?? fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignore */
  }
}

function rememberRecent(chatId) {
  if (!chatId) return;
  const next = [chatId, ...readJson(RECENTS_KEY, []).filter((id) => id !== chatId)].slice(
    0,
    8
  );
  writeJson(RECENTS_KEY, next);
  const dismissed = readJson(DISMISS_KEY, {});
  if (dismissed[chatId]) {
    delete dismissed[chatId];
    writeJson(DISMISS_KEY, dismissed);
  }
}

function shouldHideHost() {
  const path = hashPath();
  if (
    path === "/login" ||
    path === "/privacy" ||
    path === "/reset-password" ||
    path.startsWith("/watch-party/")
  ) {
    return true;
  }
  if (hashChatId() || document.body.classList.contains("is-friends-chat")) return true;
  if (path === "/friends") return true;
  return false;
}

export function createChatHeads() {
  const host = document.createElement("div");
  host.className = "chat-heads";
  host.setAttribute("aria-live", "polite");
  host.hidden = true;

  const dismiss = document.createElement("div");
  dismiss.className = "chat-heads__dismiss";
  dismiss.hidden = true;
  dismiss.innerHTML = `<span aria-hidden="true">×</span>`;
  dismiss.setAttribute("aria-hidden", "true");

  let heads = [];
  let signedIn = false;
  let refreshTimer = 0;
  let activityUnsub = null;
  let presenceUnsub = null;
  let drag = null;
  let askingPermission = false;

  const dismissedMap = () => readJson(DISMISS_KEY, {});
  const posMap = () => readJson(POS_KEY, {});

  const saveDismissed = (map) => writeJson(DISMISS_KEY, map);
  const savePos = (map) => writeJson(POS_KEY, map);

  const isDismissed = (id, previewAt) => {
    const map = dismissedMap();
    const at = map[id];
    if (!at) return false;
    if (previewAt && previewAt > at) {
      delete map[id];
      saveDismissed(map);
      return false;
    }
    return true;
  };

  const defaultPoint = (index) => {
    const nav = document.querySelector("nav.bottom-nav");
    const mobileNav =
      window.innerWidth < 768 &&
      document.body.classList.contains("has-mobile-nav") &&
      nav &&
      !nav.hidden;
    const floor = mobileNav
      ? nav.getBoundingClientRect().top - 12
      : window.innerHeight - 16;
    const x = Math.max(8, window.innerWidth - HEAD_SIZE - 12);
    const y = Math.max(12, floor - HEAD_SIZE - index * (HEAD_SIZE + 10));
    return { x, y };
  };

  const clampPoint = (x, y) => ({
    x: Math.min(Math.max(8, x), Math.max(8, window.innerWidth - HEAD_SIZE - 8)),
    y: Math.min(Math.max(8, y), Math.max(8, window.innerHeight - HEAD_SIZE - 8)),
  });

  const paintPresence = () => {
    host.querySelectorAll("[data-head-user]").forEach((el) => {
      el.classList.toggle("is-online", isUserOnline(el.dataset.headUser));
    });
  };

  const render = () => {
    const hide =
      !signedIn || !chatHeadsEnabled() || shouldHideHost() || !heads.length;
    host.hidden = hide;
    document.body.classList.toggle("has-chat-heads", !hide);
    if (hide) {
      host.replaceChildren();
      return;
    }

    const positions = posMap();
    host.innerHTML = heads
      .map((head, index) => {
        const point = positions[head.id] || defaultPoint(index);
        const name = head.name;
        const initial = escapeHtml(name.slice(0, 1).toUpperCase());
        const face = head.avatar
          ? `<img src="${escapeHtml(head.avatar)}" alt="" referrerpolicy="no-referrer" />`
          : `<span>${initial}</span>`;
        return `
          <button
            type="button"
            class="chat-head ${head.unread ? "is-unread" : ""} ${
              isUserOnline(head.userId) ? "is-online" : ""
            }"
            data-chat-head="${escapeHtml(head.id)}"
            data-head-user="${escapeHtml(head.userId || "")}"
            aria-label="${escapeHtml(
              head.unread ? `Open unread chat with ${name}` : `Open chat with ${name}`
            )}"
            style="left:${point.x}px;top:${point.y}px"
          >
            <span class="chat-head__face">${face}</span>
            ${head.unread ? `<i class="chat-head__badge" aria-hidden="true"></i>` : ""}
          </button>
        `;
      })
      .join("");
  };

  const refresh = async () => {
    if (!signedIn) {
      heads = [];
      render();
      return;
    }
    const openId = hashChatId();
    if (openId) rememberRecent(openId);

    try {
      const [friendships, activity] = await Promise.all([
        listFriendships(),
        getFriendsActivityCounts(),
      ]);
      const accepted = friendships.filter((f) => f.status === "accepted");
      const previews = await listChatPreviews(accepted.map((f) => f.id));
      const unread = new Set(activity.chatIds || []);
      const recents = readJson(RECENTS_KEY, []);
      const byId = new Map(accepted.map((f) => [f.id, f]));

      const ranked = [];
      const seen = new Set();
      const pushId = (id) => {
        if (!id || seen.has(id) || id === openId) return;
        const friend = byId.get(id);
        if (!friend) return;
        const preview = previews[id];
        if (isDismissed(id, preview?.created_at || "")) return;
        const isUnread = unread.has(id);
        const isRecent = recents.includes(id);
        if (!isUnread && !isRecent) return;
        seen.add(id);
        ranked.push({
          id,
          userId: friend.other?.id || friend.otherId || "",
          name: friend.other?.display_name || friend.other?.email || "Friend",
          avatar: friend.other?.avatar_url || "",
          unread: isUnread,
          at: preview?.created_at || "",
        });
      };

      [...unread].forEach(pushId);
      recents.forEach(pushId);
      ranked.sort((a, b) => {
        if (a.unread !== b.unread) return a.unread ? -1 : 1;
        return String(b.at).localeCompare(String(a.at));
      });
      heads = ranked.slice(0, MAX_HEADS);
    } catch {
      heads = [];
    }
    render();
    maybeAskPermission().catch(() => {});
  };

  const maybeAskPermission = async () => {
    if (!signedIn || askingPermission) return;
    if (chatHeadsGranted() || chatHeadsAsked()) return;
    if (shouldHideHost() || !heads.length) return;
    askingPermission = true;
    try {
      const allow = await showConfirm({
        title: "Allow chat heads?",
        message:
          "Chat heads show floating photos of recent and unread chats over LANTAW. If LANTAW is closed, the same friend photo appears as a chat alert. Allow notifications too so those alerts can show. You can turn chat heads off anytime in Me → Settings.",
        confirmLabel: "Allow",
        cancelLabel: "Not now",
      });
      markChatHeadsAsked();
      if (allow) {
        grantChatHeads();
        await enableNotifications().catch(() => {});
      } else setChatHeadsEnabled(false);
    } finally {
      askingPermission = false;
      render();
    }
  };

  const scheduleRefresh = () => {
    window.clearTimeout(refreshTimer);
    refreshTimer = window.setTimeout(() => {
      refresh().catch(() => {});
    }, 80);
  };

  const bindLive = (session) => {
    activityUnsub?.();
    activityUnsub = null;
    presenceUnsub?.();
    presenceUnsub = null;
    signedIn = Boolean(session?.user);
    if (!signedIn) {
      heads = [];
      render();
      return;
    }
    activityUnsub = subscribeFriendsActivity(() => scheduleRefresh());
    presenceUnsub = onPresenceChange(() => paintPresence());
    scheduleRefresh();
  };

  const dismissHead = (id) => {
    const head = heads.find((item) => item.id === id);
    const map = dismissedMap();
    map[id] = head?.at || new Date().toISOString();
    saveDismissed(map);
    const positions = posMap();
    delete positions[id];
    savePos(positions);
    heads = heads.filter((item) => item.id !== id);
    render();
  };

  const overDismiss = (x, y) => {
    const rect = dismiss.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    return Math.hypot(x - cx, y - cy) < 46;
  };

  const endDrag = (event) => {
    if (!drag) return;
    if (event.pointerId != null && event.pointerId !== drag.pointerId) return;
    const { id, moved, pointerId } = drag;
    const btn = host.querySelector(`[data-chat-head="${CSS.escape(id)}"]`);
    const droppedOnDismiss =
      moved &&
      !dismiss.hidden &&
      (dismiss.classList.contains("is-hot") || overDismiss(event.clientX, event.clientY));
    try {
      btn?.releasePointerCapture?.(pointerId);
    } catch {
      /* ignore */
    }
    document.body.classList.remove("is-chat-head-dragging");
    dismiss.hidden = true;
    dismiss.classList.remove("is-hot");

    if (moved) {
      if (droppedOnDismiss) {
        dismissHead(id);
      } else if (btn) {
        const snapped = clampPoint(
          event.clientX < window.innerWidth / 2 ? 10 : window.innerWidth - HEAD_SIZE - 10,
          btn.getBoundingClientRect().top
        );
        btn.style.left = `${snapped.x}px`;
        btn.style.top = `${snapped.y}px`;
        const positions = posMap();
        positions[id] = snapped;
        savePos(positions);
      }
    } else {
      location.hash = `#/friends?chat=${encodeURIComponent(id)}`;
    }
    drag = null;
  };

  const onPointerMove = (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    drag.moved = true;
    document.body.classList.add("is-chat-head-dragging");
    dismiss.hidden = false;
    const btn = host.querySelector(`[data-chat-head="${CSS.escape(drag.id)}"]`);
    if (!btn) return;
    const next = clampPoint(drag.origX + dx, drag.origY + dy);
    btn.style.left = `${next.x}px`;
    btn.style.top = `${next.y}px`;
    dismiss.classList.toggle("is-hot", overDismiss(event.clientX, event.clientY));
  };

  host.addEventListener("pointerdown", (event) => {
    const btn = event.target.closest?.("[data-chat-head]");
    if (!btn) return;
    if (event.pointerType !== "touch" && event.button !== 0) return;
    event.preventDefault();
    const rect = btn.getBoundingClientRect();
    drag = {
      id: btn.dataset.chatHead,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      origX: rect.left,
      origY: rect.top,
      moved: false,
    };
    try {
      btn.setPointerCapture?.(event.pointerId);
    } catch {
      /* ignore */
    }
  });

  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", endDrag);
  window.addEventListener("pointercancel", endDrag);

  const onHash = () => {
    const openId = hashChatId();
    if (openId) rememberRecent(openId);
    render();
    scheduleRefresh();
  };

  // Friends opens a thread with history.pushState, which does not fire hashchange.
  const rawPush = history.pushState.bind(history);
  const rawReplace = history.replaceState.bind(history);
  history.pushState = (...args) => {
    const ret = rawPush(...args);
    onHash();
    return ret;
  };
  history.replaceState = (...args) => {
    const ret = rawReplace(...args);
    onHash();
    return ret;
  };

  const onResize = () => {
    if (!host.hidden) render();
  };

  window.addEventListener("hashchange", onHash);
  window.addEventListener("popstate", onHash);
  window.addEventListener("resize", onResize);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") scheduleRefresh();
  });
  window.addEventListener(FRIENDS_BADGE_EVENT, scheduleRefresh);
  const onPref = () => {
    render();
    if (chatHeadsEnabled()) scheduleRefresh();
  };
  window.addEventListener(CHAT_HEADS_PREF_EVENT, onPref);
  const unsubAuth = onAuthChange((session) => bindLive(session));

  getSession()
    .then((session) => bindLive(session))
    .catch(() => bindLive(null));

  return {
    el: host,
    dismissEl: dismiss,
    destroy() {
      window.clearTimeout(refreshTimer);
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener("popstate", onHash);
      window.removeEventListener("resize", onResize);
      history.pushState = rawPush;
      history.replaceState = rawReplace;
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", endDrag);
      window.removeEventListener("pointercancel", endDrag);
      window.removeEventListener(FRIENDS_BADGE_EVENT, scheduleRefresh);
      window.removeEventListener(CHAT_HEADS_PREF_EVENT, onPref);
      activityUnsub?.();
      presenceUnsub?.();
      unsubAuth();
      host.remove();
      dismiss.remove();
    },
  };
}
