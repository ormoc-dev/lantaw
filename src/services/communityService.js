import { getSupabase } from "../lib/supabase.js";
import { getUser, resolveUserProfile } from "./authService.js";

const POSTS = "community_posts";
const REPLIES = "community_replies";
const REACTIONS = "community_reactions";
const REPLY_REACTIONS = "community_reply_reactions";
const BUCKET = "community";
const POST_MAX = 2000;
const REPLY_MAX = 1000;
const IMAGE_MAX = 4 * 1024 * 1024;
const SETUP_HINT =
  "Community needs a DB update — run supabase/migrations/202603300013_community_posts.sql";
const REACT_HINT =
  "Reactions need a DB update — run supabase/migrations/202603300014_community_reactions_edit.sql";
const THREAD_HINT =
  "Comment replies and reactions need a DB update — run supabase/migrations/202603300015_community_comment_threads.sql";

export const COMMUNITY_REACTIONS = [
  { id: "like", label: "Like", emoji: "👍" },
  { id: "love", label: "Love", emoji: "❤️" },
  { id: "haha", label: "Haha", emoji: "😂" },
  { id: "wow", label: "Wow", emoji: "😮" },
  { id: "sad", label: "Sad", emoji: "😢" },
  { id: "angry", label: "Angry", emoji: "😡" },
];

const POST_FIELDS =
  "id, user_id, kind, body, image_path, image_url, author_name, author_avatar, created_at, updated_at";
const REPLY_FIELDS =
  "id, post_id, parent_id, user_id, body, author_name, author_avatar, created_at";
const REPLY_FIELDS_FLAT =
  "id, post_id, user_id, body, author_name, author_avatar, created_at";

function setupError(error) {
  const msg = error?.message || "";
  if (/community_reply_reactions|parent_id/i.test(msg)) {
    return new Error(THREAD_HINT);
  }
  if (/community_reactions/i.test(msg)) {
    return new Error(REACT_HINT);
  }
  if (/community_posts|community_replies|schema cache|does not exist|bucket/i.test(msg)) {
    return new Error(SETUP_HINT);
  }
  return error;
}

function missingRelation(error) {
  return /schema cache|does not exist|could not find/i.test(error?.message || "");
}

function normalizeKind(kind) {
  return kind === "bug" ? "bug" : "post";
}

function imageExt(file) {
  if (file.type === "image/png") return "png";
  if (file.type === "image/webp") return "webp";
  if (file.type === "image/gif") return "gif";
  return "jpg";
}

function assertImage(file) {
  if (!file) return;
  if (!String(file.type || "").startsWith("image/")) {
    throw new Error("Choose a JPG, PNG, WebP, or GIF image");
  }
  if (file.size > IMAGE_MAX) {
    throw new Error("Keep photos under 4 MB");
  }
}

async function authorFields(user) {
  const profile = await resolveUserProfile(user);
  return {
    author_name: profile.name || user.email?.split("@")[0] || "Fan",
    author_avatar: profile.avatar || null,
  };
}

function emptyReplyMeta(reply) {
  return {
    ...reply,
    parent_id: reply.parent_id || null,
    replies: [],
    reactions: {},
    reaction_count: 0,
    my_reaction: null,
  };
}

function nestReplies(list) {
  const byId = new Map();
  for (const reply of list || []) {
    byId.set(reply.id, emptyReplyMeta(reply));
  }
  const roots = [];
  for (const reply of byId.values()) {
    const parent = reply.parent_id ? byId.get(reply.parent_id) : null;
    if (parent) parent.replies.push(reply);
    else roots.push(reply);
  }
  return roots;
}

function flattenReplies(replies, out = []) {
  for (const reply of replies || []) {
    out.push(reply);
    flattenReplies(reply.replies, out);
  }
  return out;
}

async function attachReplyReactions(posts) {
  const replies = [];
  for (const post of posts || []) flattenReplies(post.replies, replies);
  if (!replies.length) return posts;

  const ids = replies.map((reply) => reply.id);
  const user = await getUser();
  const { data, error } = await getSupabase()
    .from(REPLY_REACTIONS)
    .select("reply_id, user_id, kind")
    .in("reply_id", ids);

  if (error) {
    if (
      missingRelation(error) ||
      /community_reply_reactions/i.test(error.message || "")
    ) {
      return posts;
    }
    throw setupError(error);
  }

  const byReply = new Map();
  for (const row of data || []) {
    if (!byReply.has(row.reply_id)) byReply.set(row.reply_id, []);
    byReply.get(row.reply_id).push(row);
  }

  for (const reply of replies) {
    const list = byReply.get(reply.id) || [];
    const reactions = {};
    for (const row of list) {
      reactions[row.kind] = (reactions[row.kind] || 0) + 1;
    }
    const mine = user ? list.find((row) => row.user_id === user.id) : null;
    reply.reactions = reactions;
    reply.reaction_count = list.length;
    reply.my_reaction = mine?.kind || null;
  }
  return posts;
}

async function attachReplies(posts) {
  const rows = posts || [];
  if (!rows.length) return [];
  const ids = rows.map((p) => p.id);
  let { data, error } = await getSupabase()
    .from(REPLIES)
    .select(REPLY_FIELDS)
    .in("post_id", ids)
    .order("created_at", { ascending: true });
  if (error && /parent_id|schema cache|column/i.test(error.message || "")) {
    ({ data, error } = await getSupabase()
      .from(REPLIES)
      .select(REPLY_FIELDS_FLAT)
      .in("post_id", ids)
      .order("created_at", { ascending: true }));
  }
  if (error) throw setupError(error);

  const byPost = new Map();
  for (const reply of data || []) {
    if (!byPost.has(reply.post_id)) byPost.set(reply.post_id, []);
    byPost.get(reply.post_id).push(reply);
  }
  return attachReplyReactions(
    rows.map((post) => ({
      ...post,
      replies: nestReplies(byPost.get(post.id) || []),
    }))
  );
}

async function attachReactions(posts) {
  const rows = posts || [];
  if (!rows.length) return [];
  const ids = rows.map((p) => p.id);
  const user = await getUser();
  const { data, error } = await getSupabase()
    .from(REACTIONS)
    .select("post_id, user_id, kind")
    .in("post_id", ids);

  if (error) {
    if (missingRelation(error) || /community_reactions/i.test(error.message || "")) {
      return rows.map((post) => ({
        ...post,
        reactions: {},
        reaction_count: 0,
        my_reaction: null,
      }));
    }
    throw setupError(error);
  }

  const byPost = new Map();
  for (const row of data || []) {
    if (!byPost.has(row.post_id)) byPost.set(row.post_id, []);
    byPost.get(row.post_id).push(row);
  }

  return rows.map((post) => {
    const list = byPost.get(post.id) || [];
    const reactions = {};
    for (const row of list) {
      reactions[row.kind] = (reactions[row.kind] || 0) + 1;
    }
    const mine = user ? list.find((row) => row.user_id === user.id) : null;
    return {
      ...post,
      reactions,
      reaction_count: list.length,
      my_reaction: mine?.kind || null,
    };
  });
}

export async function listCommunityPosts({ kind = "all", limit = 40 } = {}) {
  let query = getSupabase()
    .from(POSTS)
    .select(POST_FIELDS)
    .order("created_at", { ascending: false })
    .limit(Math.min(80, Math.max(1, Number(limit) || 40)));

  if (kind === "post" || kind === "bug") {
    query = query.eq("kind", kind);
  }

  let { data, error } = await query;
  if (error && /updated_at|schema cache|column/i.test(error.message || "")) {
    let fallback = getSupabase()
      .from(POSTS)
      .select(
        "id, user_id, kind, body, image_path, image_url, author_name, author_avatar, created_at"
      )
      .order("created_at", { ascending: false })
      .limit(Math.min(80, Math.max(1, Number(limit) || 40)));
    if (kind === "post" || kind === "bug") fallback = fallback.eq("kind", kind);
    ({ data, error } = await fallback);
  }
  if (error) throw setupError(error);
  return attachReactions(await attachReplies(data || []));
}

export async function createCommunityPost({ kind = "post", body = "", file = null } = {}) {
  const user = await getUser();
  if (!user) throw new Error("Sign in to post");

  const text = String(body || "").trim();
  if (text.length > POST_MAX) {
    throw new Error(`Keep posts under ${POST_MAX} characters`);
  }
  assertImage(file);
  if (!text && !file) throw new Error("Write something or add a photo");

  const sb = getSupabase();
  let imagePath = null;
  let imageUrl = null;

  if (file) {
    imagePath = `${user.id}/${crypto.randomUUID()}.${imageExt(file)}`;
    const { error: upErr } = await sb.storage.from(BUCKET).upload(imagePath, file, {
      upsert: false,
      contentType: file.type,
      cacheControl: "3600",
    });
    if (upErr) throw setupError(upErr);
    const { data: pub } = sb.storage.from(BUCKET).getPublicUrl(imagePath);
    imageUrl = pub?.publicUrl || null;
  }

  const author = await authorFields(user);
  const { data, error } = await sb
    .from(POSTS)
    .insert({
      user_id: user.id,
      kind: normalizeKind(kind),
      body: text,
      image_path: imagePath,
      image_url: imageUrl,
      ...author,
    })
    .select(POST_FIELDS)
    .single();

  if (error) {
    if (imagePath) {
      sb.storage.from(BUCKET).remove([imagePath]).catch(() => {});
    }
    throw setupError(error);
  }

  return {
    ...data,
    replies: [],
    reactions: {},
    reaction_count: 0,
    my_reaction: null,
  };
}

async function uploadPostImage(sb, user, file) {
  assertImage(file);
  const imagePath = `${user.id}/${crypto.randomUUID()}.${imageExt(file)}`;
  const { error: upErr } = await sb.storage.from(BUCKET).upload(imagePath, file, {
    upsert: false,
    contentType: file.type,
    cacheControl: "3600",
  });
  if (upErr) throw setupError(upErr);
  const { data: pub } = sb.storage.from(BUCKET).getPublicUrl(imagePath);
  return { imagePath, imageUrl: pub?.publicUrl || null };
}

export async function updateCommunityPost(postId, bodyOrPatch, maybePatch) {
  const user = await getUser();
  if (!user) throw new Error("Sign in to edit");

  const patchIn =
    bodyOrPatch && typeof bodyOrPatch === "object"
      ? bodyOrPatch
      : { ...(maybePatch || {}), body: bodyOrPatch };
  const text = String(patchIn.body || "").trim();
  if (text.length > POST_MAX) {
    throw new Error(`Keep posts under ${POST_MAX} characters`);
  }

  const sb = getSupabase();
  const { data: existing, error: readErr } = await sb
    .from(POSTS)
    .select("id, user_id, kind, image_path, image_url")
    .eq("id", postId)
    .maybeSingle();
  if (readErr) throw setupError(readErr);
  if (!existing) throw new Error("Post not found");
  if (existing.user_id !== user.id) throw new Error("You can only edit your own posts");

  let nextPath = existing.image_path || null;
  let nextUrl = existing.image_url || null;
  let uploadedPath = null;
  if (patchIn.file) {
    const uploaded = await uploadPostImage(sb, user, patchIn.file);
    uploadedPath = uploaded.imagePath;
    nextPath = uploaded.imagePath;
    nextUrl = uploaded.imageUrl;
  } else if (patchIn.removeImage) {
    nextPath = null;
    nextUrl = null;
  }
  if (!text && !nextUrl) {
    if (uploadedPath) sb.storage.from(BUCKET).remove([uploadedPath]).catch(() => {});
    throw new Error("Write something or keep a photo");
  }

  const patch = {
    body: text,
    kind: normalizeKind(patchIn.kind || existing.kind),
    image_path: nextPath,
    image_url: nextUrl,
    updated_at: new Date().toISOString(),
  };
  let { data, error } = await sb
    .from(POSTS)
    .update(patch)
    .eq("id", postId)
    .eq("user_id", user.id)
    .select(POST_FIELDS)
    .maybeSingle();

  if (error && /updated_at|schema cache|column/i.test(error.message || "")) {
    const { updated_at, ...withoutStamp } = patch;
    ({ data, error } = await sb
      .from(POSTS)
      .update(withoutStamp)
      .eq("id", postId)
      .eq("user_id", user.id)
      .select(
        "id, user_id, kind, body, image_path, image_url, author_name, author_avatar, created_at"
      )
      .maybeSingle());
  }
  if (error) {
    if (uploadedPath) sb.storage.from(BUCKET).remove([uploadedPath]).catch(() => {});
    if (/policy|row-level|permission/i.test(error.message || "")) {
      throw new Error(REACT_HINT);
    }
    throw setupError(error);
  }
  if (
    existing.image_path &&
    existing.image_path !== nextPath
  ) {
    sb.storage.from(BUCKET).remove([existing.image_path]).catch(() => {});
  }
  return data;
}

export async function deleteCommunityPost(postId) {
  const user = await getUser();
  if (!user) throw new Error("Sign in to delete");

  const sb = getSupabase();
  const { data: existing, error: readErr } = await sb
    .from(POSTS)
    .select("id, user_id, image_path")
    .eq("id", postId)
    .maybeSingle();
  if (readErr) throw setupError(readErr);
  if (!existing) return;
  if (existing.user_id !== user.id) throw new Error("You can only delete your own posts");

  const { error } = await sb.from(POSTS).delete().eq("id", postId).eq("user_id", user.id);
  if (error) throw setupError(error);

  if (existing.image_path) {
    sb.storage.from(BUCKET).remove([existing.image_path]).catch(() => {});
  }
}

export async function addCommunityReply(postId, body, parentId = null) {
  const user = await getUser();
  if (!user) throw new Error("Sign in to reply");

  const text = String(body || "").trim();
  if (!text) throw new Error("Write a reply first");
  if (text.length > REPLY_MAX) {
    throw new Error(`Keep replies under ${REPLY_MAX} characters`);
  }

  const sb = getSupabase();
  let threadId = parentId || null;
  if (threadId) {
    const { data: parent, error: parentErr } = await sb
      .from(REPLIES)
      .select("id, post_id, parent_id")
      .eq("id", threadId)
      .maybeSingle();
    if (parentErr) throw setupError(parentErr);
    if (!parent || parent.post_id !== postId) {
      throw new Error("That comment is no longer available");
    }
    threadId = parent.parent_id || parent.id;
  }

  const author = await authorFields(user);
  const payload = {
    post_id: postId,
    user_id: user.id,
    body: text,
    ...author,
  };
  if (threadId) payload.parent_id = threadId;

  let { data, error } = await sb.from(REPLIES).insert(payload).select(REPLY_FIELDS).single();
  if (error && threadId && /parent_id|schema cache|column/i.test(error.message || "")) {
    throw new Error(THREAD_HINT);
  }
  if (error && /parent_id|schema cache|column/i.test(error.message || "")) {
    ({ data, error } = await sb
      .from(REPLIES)
      .insert({
        post_id: postId,
        user_id: user.id,
        body: text,
        ...author,
      })
      .select(REPLY_FIELDS_FLAT)
      .single());
  }
  if (error) throw setupError(error);
  return data;
}

export async function updateCommunityReply(replyId, body) {
  const user = await getUser();
  if (!user) throw new Error("Sign in to edit");

  const text = String(body || "").trim();
  if (!text) throw new Error("Write a comment first");
  if (text.length > REPLY_MAX) {
    throw new Error(`Keep comments under ${REPLY_MAX} characters`);
  }

  const { data, error } = await getSupabase()
    .from(REPLIES)
    .update({ body: text })
    .eq("id", replyId)
    .eq("user_id", user.id)
    .select(REPLY_FIELDS)
    .maybeSingle();
  if (error) {
    if (/policy|row-level|permission/i.test(error.message || "")) {
      throw new Error(REACT_HINT);
    }
    throw setupError(error);
  }
  return data;
}

export async function deleteCommunityReply(replyId) {
  const user = await getUser();
  if (!user) throw new Error("Sign in to delete");

  const { error } = await getSupabase()
    .from(REPLIES)
    .delete()
    .eq("id", replyId)
    .eq("user_id", user.id);
  if (error) throw setupError(error);
}

export async function setCommunityReplyReaction(replyId, kind) {
  const user = await getUser();
  if (!user) throw new Error("Sign in to react");

  const next = COMMUNITY_REACTIONS.some((item) => item.id === kind) ? kind : "like";
  const sb = getSupabase();
  const { data: existing, error: readErr } = await sb
    .from(REPLY_REACTIONS)
    .select("kind")
    .eq("reply_id", replyId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (readErr) throw setupError(readErr);

  if (existing?.kind === next) {
    const { error } = await sb
      .from(REPLY_REACTIONS)
      .delete()
      .eq("reply_id", replyId)
      .eq("user_id", user.id);
    if (error) throw setupError(error);
    return null;
  }

  const { error } = await sb.from(REPLY_REACTIONS).upsert(
    {
      reply_id: replyId,
      user_id: user.id,
      kind: next,
    },
    { onConflict: "reply_id,user_id" }
  );
  if (error) throw setupError(error);
  return next;
}

export async function setCommunityReaction(postId, kind) {
  const user = await getUser();
  if (!user) throw new Error("Sign in to react");

  const next = COMMUNITY_REACTIONS.some((item) => item.id === kind) ? kind : "like";
  const sb = getSupabase();
  const { data: existing, error: readErr } = await sb
    .from(REACTIONS)
    .select("kind")
    .eq("post_id", postId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (readErr) throw setupError(readErr);

  if (existing?.kind === next) {
    const { error } = await sb
      .from(REACTIONS)
      .delete()
      .eq("post_id", postId)
      .eq("user_id", user.id);
    if (error) throw setupError(error);
    return null;
  }

  const { error } = await sb.from(REACTIONS).upsert(
    {
      post_id: postId,
      user_id: user.id,
      kind: next,
    },
    { onConflict: "post_id,user_id" }
  );
  if (error) throw setupError(error);
  return next;
}

export function subscribeCommunity(onChange, { debounceMs = 700 } = {}) {
  const sb = getSupabase();
  let timer = null;
  const kick = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      try {
        onChange?.();
      } catch {
        /* ignore */
      }
    }, debounceMs);
  };

  const channel = sb
    .channel(`lantaw-community:${Date.now()}`)
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: POSTS },
      kick
    )
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: REPLIES },
      kick
    )
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: REACTIONS },
      kick
    )
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: REPLY_REACTIONS },
      kick
    )
    .subscribe();

  return () => {
    window.clearTimeout(timer);
    sb.removeChannel(channel);
  };
}
