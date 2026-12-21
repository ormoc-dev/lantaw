import { getUser, resolveUserProfile } from "../services/authService.js";
import {
  addCommunityReply,
  COMMUNITY_REACTIONS,
  createCommunityPost,
  deleteCommunityPost,
  deleteCommunityReply,
  listCommunityPosts,
  setCommunityReaction,
  setCommunityReplyReaction,
  subscribeCommunity,
  updateCommunityPost,
  updateCommunityReply,
} from "../services/communityService.js?v=201";
import { loadingHtml } from "../components/Loading.js";
import { showConfirm } from "../lib/appModal.js";
import { closePhotoEditor, openPhotoEditor } from "../lib/photoEditor.js";

function escapeHtml(str = "") {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function formatTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const sec = Math.max(0, Math.floor((Date.now() - d.getTime()) / 1000));
  if (sec < 45) return "just now";
  if (sec < 3600) return `${Math.max(1, Math.floor(sec / 60))}m`;
  if (sec < 86400) return `${Math.max(1, Math.floor(sec / 3600))}h`;
  if (sec < 86400 * 7) return `${Math.max(1, Math.floor(sec / 86400))}d`;
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
}

function avatarHtml(name, url) {
  const initial = String(name || "F").slice(0, 1).toUpperCase();
  if (url) {
    return `<img class="community-avatar" src="${escapeHtml(
      url
    )}" alt="" referrerpolicy="no-referrer" />`;
  }
  return `<span class="community-avatar community-avatar--fallback" aria-hidden="true">${escapeHtml(
    initial
  )}</span>`;
}

export async function CommunityView(root) {
  root.innerHTML = `
    <div class="page-pad community-page">
      <form class="community-compose" id="community-compose">
        <div class="community-compose__top">
          <span id="community-me-avatar">${avatarHtml("You", null)}</span>
          <textarea
            id="community-body"
            rows="1"
            maxlength="2000"
            placeholder="What's on your mind?"
            aria-label="Post text"
          ></textarea>
        </div>
        <div class="community-compose__preview" id="community-preview" hidden>
          <button type="button" class="community-compose__edit-photo" id="community-edit-photo" aria-label="Edit photo">
            <img id="community-preview-img" alt="Selected photo" />
          </button>
          <button type="button" class="community-compose__clear" id="community-clear-photo" aria-label="Remove photo">Remove</button>
        </div>
        <div class="community-compose__bar">
          <label class="community-compose__action community-compose__photo">
            <input id="community-file" type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden />
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <rect x="3.5" y="5.5" width="17" height="13" rx="2.2" fill="none" stroke="currentColor" stroke-width="1.8"/>
              <circle cx="9" cy="10.2" r="1.5" fill="currentColor"/>
              <path d="m7.2 16.2 3.3-3.4 2.3 2.3 2.2-2.6 3.8 3.7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
            </svg>
            Photo
          </label>
          <button type="button" class="community-compose__action" data-kind="bug" aria-pressed="false">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M8 9.2h8M9.2 4.8 8 7.2m6.8-2.4L16 7.2M7 12.5h10M8.2 19.2 7 16.8m8.8 2.4 1.2-2.4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
              <rect x="7.2" y="7.2" width="9.6" height="9.6" rx="3.2" fill="none" stroke="currentColor" stroke-width="1.8"/>
            </svg>
            Bug
          </button>
          <button type="submit" class="community-compose__post" id="community-submit">Post</button>
        </div>
        <p class="community-compose__error" id="community-error" hidden></p>
      </form>

      <div class="community-filters" role="tablist" aria-label="Filter posts">
        <button type="button" class="community-chip is-active" data-filter="all">All</button>
        <button type="button" class="community-chip" data-filter="post">Posts</button>
        <button type="button" class="community-chip" data-filter="bug">Bugs</button>
      </div>

      <div class="community-feed" id="community-feed">
        ${loadingHtml()}
      </div>
    </div>
  `;

  const form = root.querySelector("#community-compose");
  const bodyEl = root.querySelector("#community-body");
  const fileEl = root.querySelector("#community-file");
  const preview = root.querySelector("#community-preview");
  const previewImg = root.querySelector("#community-preview-img");
  const errorEl = root.querySelector("#community-error");
  const feed = root.querySelector("#community-feed");
  const submitBtn = root.querySelector("#community-submit");

  let kind = "post";
  let filter = "all";
  let file = null;
  let previewUrl = "";
  let posts = [];
  let meId = null;
  let meName = "You";
  let meAvatar = null;
  let replyTarget = null;
  let menuId = null;
  let reactPickerId = null;
  const openThreads = new Set();
  const threadLimits = new Map();
  const openReplyThreads = new Set();
  const COMMENT_PAGE = 3;
  let editPostId = null;
  let editReplyId = null;
  let editDraft = null;
  let reactHoldTimer = null;
  let reactHoldOpened = false;
  let busy = false;
  let loadToken = 0;
  let feedPaintKey = "";
  let unsub = null;
  let gone = false;
  let firstName = "";

  const friendlyError = (msg) => {
    if (/Community needs a DB update/i.test(msg || "")) {
      return "Community isn’t ready yet. Run the Community SQL in Supabase, then refresh.";
    }
    if (/Comment replies and reactions need a DB update/i.test(msg || "")) {
      return "Comment replies and reactions need a DB update. Run supabase/migrations/202603300015_community_comment_threads.sql, then refresh.";
    }
    if (/Reactions need a DB update/i.test(msg || "")) {
      return "Reactions and edit need a DB update. Run supabase/migrations/202603300014_community_reactions_edit.sql, then refresh.";
    }
    return msg;
  };

  const setError = (msg) => {
    if (!msg) {
      errorEl.hidden = true;
      errorEl.textContent = "";
      return;
    }
    errorEl.hidden = false;
    errorEl.textContent = friendlyError(msg);
  };

  const clearPhoto = () => {
    file = null;
    fileEl.value = "";
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = "";
    preview.hidden = true;
    previewImg.removeAttribute("src");
  };

  const showPhoto = (next) => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    file = next;
    previewUrl = URL.createObjectURL(next);
    previewImg.src = previewUrl;
    preview.hidden = false;
    paintComposeKind();
  };

  const clearEditDraft = () => {
    if (editDraft?.previewUrl) URL.revokeObjectURL(editDraft.previewUrl);
    editDraft = null;
  };

  const beginEditPost = (postId) => {
    const post = posts.find((item) => item.id === postId);
    clearEditDraft();
    editPostId = postId;
    editReplyId = null;
    editDraft = {
      kind: post?.kind === "bug" ? "bug" : "post",
      body: post?.body || "",
      file: null,
      previewUrl: "",
      removeImage: false,
    };
  };

  const fileFromUrl = async (url) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error("Could not open that photo");
    const blob = await res.blob();
    const type = blob.type && blob.type.startsWith("image/") ? blob.type : "image/jpeg";
    return new File([blob], "photo.jpg", { type });
  };

  const editPhoto = async (source) => {
    if (!source) return null;
    try {
      return await openPhotoEditor(source);
    } catch (err) {
      setError(err.message || "Could not edit that photo");
      return null;
    }
  };

  const growBody = () => {
    bodyEl.style.height = "auto";
    const next = Math.min(bodyEl.scrollHeight, 160);
    bodyEl.style.height = `${next}px`;
    bodyEl.classList.toggle("is-expanded", next > 48);
  };

  const paintComposeKind = () => {
    form.querySelectorAll("[data-kind]").forEach((btn) => {
      const on = btn.dataset.kind === kind;
      btn.classList.toggle("is-active", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    });
    bodyEl.placeholder =
      kind === "bug"
        ? "Describe the bug…"
        : file
          ? "Add a caption…"
          : firstName
            ? `What's on your mind, ${firstName}?`
            : "What's on your mind?";
    submitBtn.textContent = kind === "bug" ? "Report" : "Post";
  };

  const reactionMeta = (id) =>
    COMMUNITY_REACTIONS.find((item) => item.id === id) || COMMUNITY_REACTIONS[0];

  const menuHtml = (kindName, id) => `
    <div class="community-menu">
      <button type="button" class="community-menu__btn" data-menu="${escapeHtml(
        `${kindName}:${id}`
      )}" aria-label="More" aria-expanded="${menuId === `${kindName}:${id}` ? "true" : "false"}">
        <span></span><span></span><span></span>
      </button>
      ${
        menuId === `${kindName}:${id}`
          ? `<div class="community-menu__list" role="menu">
              <button type="button" role="menuitem" data-edit-${kindName}="${escapeHtml(
                id
              )}">Edit</button>
              <button type="button" role="menuitem" data-delete-${kindName}="${escapeHtml(
                id
              )}">Delete</button>
            </div>`
          : ""
      }
    </div>
  `;

  const commentCount = (replies) =>
    (replies || []).reduce(
      (total, reply) => total + 1 + commentCount(reply.replies),
      0
    );

  const commentComposeHtml = (postId, placeholder) => `
    <form class="community-comment-compose" data-reply-form="${escapeHtml(postId)}">
      ${avatarHtml(meName, meAvatar)}
      <input
        type="text"
        maxlength="1000"
        placeholder="${escapeHtml(placeholder)}"
        aria-label="${escapeHtml(placeholder)}"
        autofocus
      />
      <button type="submit" class="community-text-btn is-strong">Send</button>
    </form>
  `;

  const replyCard = (reply, postId, { nested = false, threadId = null } = {}) => {
    const name = reply.author_name || "Fan";
    const mine = meId && reply.user_id === meId;
    const editing = editReplyId === reply.id;
    const mineReact = reply.my_reaction ? reactionMeta(reply.my_reaction) : null;
    const topReacts = COMMUNITY_REACTIONS.filter(
      (item) => Number(reply.reactions?.[item.id]) > 0
    ).slice(0, 3);
    const pickerKey = `reply:${reply.id}`;
    const rootId = threadId || reply.id;
    const children = reply.replies || [];
    const composingHere =
      replyTarget?.postId === postId && replyTarget?.parentId === rootId && !nested;
    return `
      <article class="community-reply${
        nested ? " community-reply--nested" : ""
      }" data-reply-id="${escapeHtml(reply.id)}">
        ${avatarHtml(name, reply.author_avatar)}
        <div class="community-reply__body">
          <div class="community-comment">
            <div class="community-reply__top">
              <strong>${escapeHtml(name)}</strong>
              ${mine ? menuHtml("reply", reply.id) : ""}
            </div>
            ${
              editing
                ? `<form class="community-edit-form" data-edit-reply-form="${escapeHtml(
                    reply.id
                  )}">
                    <textarea rows="2" maxlength="1000" required>${escapeHtml(
                      reply.body
                    )}</textarea>
                    <div class="community-reply-form__actions">
                      <button type="button" class="community-text-btn" data-edit-cancel>Cancel</button>
                      <button type="submit" class="community-text-btn is-strong">Save</button>
                    </div>
                  </form>`
                : `<p>${escapeHtml(reply.body)}</p>`
            }
            ${
              reply.reaction_count
                ? `<span class="community-comment__reacts" aria-label="${reply.reaction_count} reactions">${topReacts
                    .map((item) => item.emoji)
                    .join("")}<em>${reply.reaction_count}</em></span>`
                : ""
            }
          </div>
          ${
            editing
              ? ""
              : `<div class="community-reply__actions">
                  <div class="community-react community-react--comment">
                    <button
                      type="button"
                      class="community-reply__act${mineReact ? " is-active" : ""}"
                      data-react-reply="${escapeHtml(reply.id)}"
                      data-react-kind="${escapeHtml(mineReact?.id || "like")}"
                    >${mineReact ? mineReact.label : "Like"}</button>
                    ${
                      reactPickerId === pickerKey
                        ? `<div class="community-react__picker" role="menu">
                            ${COMMUNITY_REACTIONS.map(
                              (item) =>
                                `<button type="button" data-react-pick-reply="${escapeHtml(
                                  reply.id
                                )}" data-react-kind="${item.id}" aria-label="${item.label}">${
                                  item.emoji
                                }</button>`
                            ).join("")}
                          </div>`
                        : ""
                    }
                  </div>
                  <button
                    type="button"
                    class="community-reply__act${
                      replyTarget?.fromId === reply.id ? " is-active" : ""
                    }"
                    data-reply-comment="${escapeHtml(rootId)}"
                    data-reply-post="${escapeHtml(postId)}"
                    data-reply-name="${escapeHtml(name)}"
                    data-reply-from="${escapeHtml(reply.id)}"
                  >Reply</button>
                  <time datetime="${escapeHtml(reply.created_at)}">${escapeHtml(
                    formatTime(reply.created_at)
                  )}</time>
                </div>`
          }
          ${
            children.length
              ? openReplyThreads.has(reply.id) || composingHere
                ? `<div class="community-reply-thread">
                    ${children
                      .map((child) =>
                        replyCard(child, postId, { nested: true, threadId: rootId })
                      )
                      .join("")}
                    ${
                      composingHere
                        ? ""
                        : `<button type="button" class="community-thread-btn" data-hide-replies="${escapeHtml(
                            reply.id
                          )}">Hide replies</button>`
                    }
                  </div>`
                : `<button type="button" class="community-thread-btn" data-show-replies="${escapeHtml(
                    reply.id
                  )}">View ${children.length} repl${children.length === 1 ? "y" : "ies"}</button>`
              : ""
          }
          ${
            composingHere
              ? commentComposeHtml(
                  postId,
                  replyTarget?.name ? `Reply to ${replyTarget.name}…` : "Write a reply…"
                )
              : ""
          }
        </div>
      </article>
    `;
  };

  const postCard = (post) => {
    const name = post.author_name || "Fan";
    const mine = meId && post.user_id === meId;
    const replies = post.replies || [];
    const comments = commentCount(replies);
    const kindLabel = post.kind === "bug" ? "Bug" : "Post";
    const mineReact = post.my_reaction ? reactionMeta(post.my_reaction) : null;
    const topReacts = COMMUNITY_REACTIONS.filter(
      (item) => Number(post.reactions?.[item.id]) > 0
    ).slice(0, 3);
    const editing = editPostId === post.id;
    const draft = editing ? editDraft : null;
    const editKind = (draft ? draft.kind : post.kind) === "bug" ? "bug" : "post";
    const editBody = draft ? draft.body : post.body || "";
    const editImage = draft?.file
      ? draft.previewUrl
      : draft?.removeImage
        ? ""
        : post.image_url || "";
    const commenting = replyTarget?.postId === post.id && !replyTarget?.parentId;
    const commentsOpen = openThreads.has(post.id);
    const visibleLimit = Math.max(COMMENT_PAGE, threadLimits.get(post.id) || 0);
    const hiddenCount = commentsOpen ? Math.max(0, replies.length - visibleLimit) : 0;
    const visibleReplies = commentsOpen ? replies.slice(hiddenCount) : [];
    return `
      <article class="community-card" data-post-id="${escapeHtml(post.id)}">
        <header class="community-card__head">
          ${avatarHtml(name, post.author_avatar)}
          <div class="community-card__meta">
            <strong>${escapeHtml(name)}</strong>
            <span>
              <em class="community-kind community-kind--${
                post.kind === "bug" ? "bug" : "post"
              }">${kindLabel}</em>
              <time datetime="${escapeHtml(post.created_at)}">${escapeHtml(
                formatTime(post.updated_at || post.created_at)
              )}</time>
            </span>
          </div>
          ${mine ? menuHtml("post", post.id) : ""}
        </header>
        ${
          editing
            ? `<form class="community-edit-form" data-edit-post-form="${escapeHtml(post.id)}">
                <div class="community-edit-form__tools" role="group" aria-label="Post type">
                  <button type="button" class="community-chip${
                    editKind === "post" ? " is-active" : ""
                  }" data-edit-kind="post">Post</button>
                  <button type="button" class="community-chip${
                    editKind === "bug" ? " is-active" : ""
                  }" data-edit-kind="bug">Bug</button>
                </div>
                <textarea rows="3" maxlength="2000">${escapeHtml(editBody)}</textarea>
                ${
                  editImage
                    ? `<div class="community-edit-form__photo">
                        <img src="${escapeHtml(editImage)}" alt="" />
                        <div class="community-edit-form__photo-actions">
                          <button type="button" class="community-text-btn" data-edit-photo-change>Change photo</button>
                          <button type="button" class="community-text-btn" data-edit-photo-edit>Edit photo</button>
                          <button type="button" class="community-text-btn" data-edit-photo-remove>Remove photo</button>
                        </div>
                      </div>`
                    : `<button type="button" class="community-text-btn" data-edit-photo-change>Add photo</button>`
                }
                <input data-edit-photo-file type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden />
                <div class="community-reply-form__actions">
                  <button type="button" class="community-text-btn" data-edit-cancel>Cancel</button>
                  <button type="submit" class="community-text-btn is-strong">Save</button>
                </div>
              </form>`
            : post.body
              ? `<p class="community-card__body">${escapeHtml(post.body)}</p>`
              : ""
        }
        ${
          !editing && post.image_url
            ? `<button type="button" class="community-card__photo" data-open-photo="${escapeHtml(
                post.image_url
              )}">
                <img src="${escapeHtml(post.image_url)}" alt="" loading="lazy" />
              </button>`
            : ""
        }
        ${
          post.reaction_count || comments
            ? `<div class="community-card__stats">
          <span>${
            post.reaction_count
              ? `${topReacts.map((item) => item.emoji).join("")} ${post.reaction_count}`
              : ""
          }</span>
          ${
            comments
              ? `<button type="button" class="community-card__comments" data-toggle-comments="${escapeHtml(
                  post.id
                )}" aria-expanded="${commentsOpen ? "true" : "false"}">${
                  commentsOpen ? "Hide comments" : `View ${comments} comment${comments === 1 ? "" : "s"}`
                }</button>`
              : ""
          }
        </div>`
            : ""
        }
        <div class="community-card__actions">
          <div class="community-react">
            <button
              type="button"
              class="community-action${mineReact ? " is-active" : ""}"
              data-react-post="${escapeHtml(post.id)}"
              data-react-kind="${escapeHtml(mineReact?.id || "like")}"
            >
              ${
                mineReact
                  ? `<span class="community-action__emoji">${mineReact.emoji}</span>`
                  : `<svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M8.2 10.4V19H5.6A1.6 1.6 0 0 1 4 17.4v-5.4A1.6 1.6 0 0 1 5.6 10.4h2.6Z" fill="none" stroke="currentColor" stroke-width="1.7"/>
                      <path d="M8.2 10.4 11 5.6A1.8 1.8 0 0 1 14.3 7v2.2h3.4a1.8 1.8 0 0 1 1.76 2.2l-1.1 5.3A1.8 1.8 0 0 1 16.6 19H8.2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
                    </svg>`
              }
              ${mineReact ? mineReact.label : "Like"}
            </button>
            ${
              reactPickerId === `post:${post.id}`
                ? `<div class="community-react__picker" role="menu">
                    ${COMMUNITY_REACTIONS.map(
                      (item) =>
                        `<button type="button" data-react-pick="${escapeHtml(
                          post.id
                        )}" data-react-kind="${item.id}" aria-label="${item.label}">${
                          item.emoji
                        }</button>`
                    ).join("")}
                  </div>`
                : ""
            }
          </div>
          <button type="button" class="community-action${
            commenting ? " is-active" : ""
          }" data-reply-post="${escapeHtml(post.id)}">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M5.2 6.2h13.6A1.8 1.8 0 0 1 20.6 8v6.4a1.8 1.8 0 0 1-1.8 1.8H10l-3.8 2.8v-2.8H5.2A1.8 1.8 0 0 1 3.4 14.4V8A1.8 1.8 0 0 1 5.2 6.2Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
            </svg>
            Comment
          </button>
        </div>
        ${
          commentsOpen && visibleReplies.length
            ? `<div class="community-replies">
                ${
                  hiddenCount
                    ? `<button type="button" class="community-thread-btn" data-more-comments="${escapeHtml(
                        post.id
                      )}">View ${hiddenCount} more comment${hiddenCount === 1 ? "" : "s"}</button>`
                    : ""
                }
                ${visibleReplies.map((reply) => replyCard(reply, post.id)).join("")}
              </div>`
            : ""
        }
        ${commenting ? commentComposeHtml(post.id, "Write a comment…") : ""}
      </article>
    `;
  };

  const paintFeed = () => {
    const nextKey = JSON.stringify({
      filter,
      posts,
      replyTarget,
      menuId,
      reactPickerId,
      editPostId,
      editReplyId,
      editDraft,
      open: [...openThreads],
      limits: [...threadLimits],
      replies: [...openReplyThreads],
    });
    if (nextKey === feedPaintKey && feed.childElementCount) return;
    feedPaintKey = nextKey;
    if (!posts.length) {
      feed.innerHTML = `<p class="muted community-empty">${
        filter === "bug"
          ? "No bug reports yet."
          : filter === "post"
            ? "No posts yet. Be the first."
            : "No posts yet. Share something with the community."
      }</p>`;
      return;
    }
    feed.innerHTML = posts.map(postCard).join("");
    if (replyTarget?.postId) {
      feed
        .querySelector(`[data-reply-form="${CSS.escape(replyTarget.postId)}"] input`)
        ?.focus();
    }
    if (editPostId) {
      feed.querySelector("[data-edit-post-form] textarea")?.focus();
    }
    if (editReplyId) {
      feed.querySelector("[data-edit-reply-form] textarea")?.focus();
    }
  };

  const loadPosts = async ({ quiet = false } = {}) => {
    const token = ++loadToken;
    if (!quiet) {
      feedPaintKey = "";
      feed.innerHTML = loadingHtml();
    }
    try {
      const next = await listCommunityPosts({ kind: filter, limit: 40 });
      if (gone || token !== loadToken) return;
      posts = next;
      paintFeed();
    } catch (err) {
      if (gone || token !== loadToken) return;
      const setup = /Community needs a DB update/i.test(err.message || "");
      feed.innerHTML = setup
        ? `<p class="muted">Community isn’t ready yet. Run <code>supabase/migrations/202603300013_community_posts.sql</code> in the Supabase SQL Editor, then refresh.</p>`
        : `<p class="muted">${escapeHtml(err.message)}</p>`;
    }
  };

  form.querySelectorAll("[data-kind]").forEach((btn) => {
    btn.addEventListener("click", () => {
      kind = kind === "bug" ? "post" : "bug";
      paintComposeKind();
      bodyEl.focus();
    });
  });

  bodyEl.addEventListener("input", growBody);

  root.querySelectorAll("[data-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      filter = btn.dataset.filter || "all";
      root.querySelectorAll("[data-filter]").forEach((el) => {
        el.classList.toggle("is-active", el === btn);
      });
      replyTarget = null;
      menuId = null;
      reactPickerId = null;
      loadPosts();
    });
  });

  fileEl.addEventListener("change", async () => {
    const next = fileEl.files?.[0] || null;
    if (!next) return;
    try {
      if (!String(next.type || "").startsWith("image/")) {
        throw new Error("Choose a JPG, PNG, WebP, or GIF image");
      }
      if (next.size > 4 * 1024 * 1024) {
        throw new Error("Keep photos under 4 MB");
      }
      setError("");
      const edited = await editPhoto(next);
      fileEl.value = "";
      if (!edited) return;
      showPhoto(edited);
    } catch (err) {
      fileEl.value = "";
      setError(err.message);
    }
  });

  root.querySelector("#community-edit-photo")?.addEventListener("click", async () => {
    if (!file) return;
    const edited = await editPhoto(file);
    if (edited) showPhoto(edited);
  });

  root.querySelector("#community-clear-photo")?.addEventListener("click", () => {
    clearPhoto();
    paintComposeKind();
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (busy) return;
    busy = true;
    submitBtn.disabled = true;
    setError("");
    try {
      await createCommunityPost({
        kind,
        body: bodyEl.value,
        file,
      });
      const postedKind = kind;
      bodyEl.value = "";
      growBody();
      clearPhoto();
      kind = "post";
      paintComposeKind();
      if (filter !== "all" && filter !== postedKind) {
        filter = "all";
        root.querySelectorAll("[data-filter]").forEach((el) => {
          el.classList.toggle("is-active", el.dataset.filter === "all");
        });
      }
      await loadPosts({ quiet: true });
    } catch (err) {
      setError(err.message || "Could not post");
    } finally {
      busy = false;
      submitBtn.disabled = false;
    }
  });

  const closeMenus = () => {
    if (!menuId && !reactPickerId) return;
    menuId = null;
    reactPickerId = null;
    paintFeed();
  };

  feed.addEventListener("pointerdown", (e) => {
    const likeBtn = e.target.closest("[data-react-post], [data-react-reply]");
    if (!likeBtn) return;
    reactHoldOpened = false;
    window.clearTimeout(reactHoldTimer);
    reactHoldTimer = window.setTimeout(() => {
      reactHoldOpened = true;
      reactPickerId = likeBtn.dataset.reactReply
        ? `reply:${likeBtn.dataset.reactReply}`
        : `post:${likeBtn.dataset.reactPost}`;
      menuId = null;
      paintFeed();
    }, 380);
  });

  feed.addEventListener("pointerup", () => {
    window.clearTimeout(reactHoldTimer);
  });
  feed.addEventListener("pointercancel", () => {
    window.clearTimeout(reactHoldTimer);
  });

  feed.addEventListener("click", async (e) => {
    const photoBtn = e.target.closest("[data-open-photo]");
    if (photoBtn) {
      openPhoto(photoBtn.dataset.openPhoto);
      return;
    }

    const menuBtn = e.target.closest("[data-menu]");
    if (menuBtn) {
      menuId = menuId === menuBtn.dataset.menu ? null : menuBtn.dataset.menu;
      reactPickerId = null;
      paintFeed();
      return;
    }

    const pickReplyReact = e.target.closest("[data-react-pick-reply]");
    if (pickReplyReact) {
      try {
        await setCommunityReplyReaction(
          pickReplyReact.dataset.reactPickReply,
          pickReplyReact.dataset.reactKind
        );
        reactPickerId = null;
        await loadPosts({ quiet: true });
      } catch (err) {
        setError(err.message);
      }
      return;
    }

    const pickReact = e.target.closest("[data-react-pick]");
    if (pickReact) {
      try {
        await setCommunityReaction(
          pickReact.dataset.reactPick,
          pickReact.dataset.reactKind
        );
        reactPickerId = null;
        await loadPosts({ quiet: true });
      } catch (err) {
        setError(err.message);
      }
      return;
    }

    const likeReplyBtn = e.target.closest("[data-react-reply]");
    if (likeReplyBtn) {
      if (reactHoldOpened) {
        reactHoldOpened = false;
        return;
      }
      try {
        await setCommunityReplyReaction(
          likeReplyBtn.dataset.reactReply,
          likeReplyBtn.dataset.reactKind || "like"
        );
        await loadPosts({ quiet: true });
      } catch (err) {
        setError(err.message);
      }
      return;
    }

    const likeBtn = e.target.closest("[data-react-post]");
    if (likeBtn) {
      if (reactHoldOpened) {
        reactHoldOpened = false;
        return;
      }
      try {
        await setCommunityReaction(
          likeBtn.dataset.reactPost,
          likeBtn.dataset.reactKind || "like"
        );
        await loadPosts({ quiet: true });
      } catch (err) {
        setError(err.message);
      }
      return;
    }

    const toggleComments = e.target.closest("[data-toggle-comments]");
    if (toggleComments) {
      const postId = toggleComments.dataset.toggleComments;
      if (openThreads.has(postId)) {
        openThreads.delete(postId);
        if (replyTarget?.postId === postId) replyTarget = null;
      } else {
        openThreads.add(postId);
      }
      menuId = null;
      paintFeed();
      return;
    }

    const moreComments = e.target.closest("[data-more-comments]");
    if (moreComments) {
      const postId = moreComments.dataset.moreComments;
      const post = posts.find((item) => item.id === postId);
      const current = Math.max(COMMENT_PAGE, threadLimits.get(postId) || 0);
      threadLimits.set(postId, current + COMMENT_PAGE);
      if (post && current + COMMENT_PAGE >= (post.replies || []).length) {
        threadLimits.set(postId, (post.replies || []).length);
      }
      paintFeed();
      return;
    }

    const showReplies = e.target.closest("[data-show-replies]");
    if (showReplies) {
      openReplyThreads.add(showReplies.dataset.showReplies);
      paintFeed();
      return;
    }

    const hideReplies = e.target.closest("[data-hide-replies]");
    if (hideReplies) {
      openReplyThreads.delete(hideReplies.dataset.hideReplies);
      paintFeed();
      return;
    }

    const replyCommentBtn = e.target.closest("[data-reply-comment]");
    if (replyCommentBtn) {
      const next = {
        postId: replyCommentBtn.dataset.replyPost,
        parentId: replyCommentBtn.dataset.replyComment,
        fromId: replyCommentBtn.dataset.replyFrom,
        name: replyCommentBtn.dataset.replyName || "",
      };
      if (replyTarget?.fromId === next.fromId) {
        replyTarget = null;
      } else {
        replyTarget = next;
        openThreads.add(next.postId);
        openReplyThreads.add(next.parentId);
      }
      menuId = null;
      paintFeed();
      return;
    }

    const replyBtn = e.target.closest("[data-reply-post]");
    if (replyBtn) {
      const postId = replyBtn.dataset.replyPost;
      if (replyTarget?.postId === postId && !replyTarget?.parentId) {
        replyTarget = null;
      } else {
        replyTarget = { postId, parentId: null, fromId: null, name: "" };
        openThreads.add(postId);
      }
      menuId = null;
      paintFeed();
      return;
    }

    const editPost = e.target.closest("[data-edit-post]");
    if (editPost) {
      beginEditPost(editPost.dataset.editPost);
      menuId = null;
      paintFeed();
      return;
    }

    const editKindBtn = e.target.closest("[data-edit-kind]");
    if (editKindBtn && editDraft) {
      const area = feed.querySelector("[data-edit-post-form] textarea");
      if (area) editDraft.body = area.value;
      editDraft.kind = editKindBtn.dataset.editKind === "bug" ? "bug" : "post";
      paintFeed();
      return;
    }

    const editPhotoChange = e.target.closest("[data-edit-photo-change]");
    if (editPhotoChange) {
      const area = feed.querySelector("[data-edit-post-form] textarea");
      if (area && editDraft) editDraft.body = area.value;
      feed.querySelector("[data-edit-photo-file]")?.click();
      return;
    }

    const editPhotoEdit = e.target.closest("[data-edit-photo-edit]");
    if (editPhotoEdit && editDraft) {
      const area = feed.querySelector("[data-edit-post-form] textarea");
      if (area) editDraft.body = area.value;
      try {
        const post = posts.find((item) => item.id === editPostId);
        const source =
          editDraft.file ||
          (post?.image_url && !editDraft.removeImage
            ? await fileFromUrl(post.image_url)
            : null);
        const edited = await editPhoto(source);
        if (!edited) return;
        if (editDraft.previewUrl) URL.revokeObjectURL(editDraft.previewUrl);
        editDraft.file = edited;
        editDraft.previewUrl = URL.createObjectURL(edited);
        editDraft.removeImage = false;
        paintFeed();
      } catch (err) {
        setError(err.message || "Could not edit that photo");
      }
      return;
    }

    const editPhotoRemove = e.target.closest("[data-edit-photo-remove]");
    if (editPhotoRemove && editDraft) {
      const area = feed.querySelector("[data-edit-post-form] textarea");
      if (area) editDraft.body = area.value;
      if (editDraft.previewUrl) URL.revokeObjectURL(editDraft.previewUrl);
      editDraft.file = null;
      editDraft.previewUrl = "";
      editDraft.removeImage = true;
      paintFeed();
      return;
    }

    const editReply = e.target.closest("[data-edit-reply]");
    if (editReply) {
      editReplyId = editReply.dataset.editReply;
      editPostId = null;
      clearEditDraft();
      menuId = null;
      paintFeed();
      return;
    }

    if (e.target.closest("[data-edit-cancel]")) {
      editPostId = null;
      editReplyId = null;
      clearEditDraft();
      paintFeed();
      return;
    }

    const delPost = e.target.closest("[data-delete-post]");
    if (delPost) {
      menuId = null;
      const ok = await showConfirm({
        title: "Delete post",
        message: "Remove this post from Community?",
        confirmLabel: "Delete",
        danger: true,
      });
      if (!ok) {
        paintFeed();
        return;
      }
      try {
        await deleteCommunityPost(delPost.dataset.deletePost);
        await loadPosts({ quiet: true });
      } catch (err) {
        setError(err.message);
      }
      return;
    }

    const delReply = e.target.closest("[data-delete-reply]");
    if (delReply) {
      menuId = null;
      const ok = await showConfirm({
        title: "Delete comment",
        message: "Remove this comment and its replies?",
        confirmLabel: "Delete",
        danger: true,
      });
      if (!ok) {
        paintFeed();
        return;
      }
      try {
        await deleteCommunityReply(delReply.dataset.deleteReply);
        await loadPosts({ quiet: true });
      } catch (err) {
        setError(err.message);
      }
      return;
    }

    if (!e.target.closest(".community-menu, .community-react")) {
      closeMenus();
    }
  });

  feed.addEventListener("input", (e) => {
    if (!editDraft || !e.target.closest("[data-edit-post-form]")) return;
    if (e.target.matches("textarea")) editDraft.body = e.target.value;
  });

  feed.addEventListener("change", async (e) => {
    const input = e.target.closest("[data-edit-photo-file]");
    if (!input || !editDraft) return;
    const next = input.files?.[0] || null;
    input.value = "";
    if (!next) return;
    try {
      if (!String(next.type || "").startsWith("image/")) {
        throw new Error("Choose a JPG, PNG, WebP, or GIF image");
      }
      if (next.size > 4 * 1024 * 1024) {
        throw new Error("Keep photos under 4 MB");
      }
      const edited = await editPhoto(next);
      if (!edited) return;
      if (editDraft.previewUrl) URL.revokeObjectURL(editDraft.previewUrl);
      editDraft.file = edited;
      editDraft.previewUrl = URL.createObjectURL(edited);
      editDraft.removeImage = false;
      paintFeed();
    } catch (err) {
      setError(err.message || "Could not use that photo");
    }
  });

  feed.addEventListener("submit", async (e) => {
    const editPostForm = e.target.closest("[data-edit-post-form]");
    if (editPostForm) {
      e.preventDefault();
      const textarea = editPostForm.querySelector("textarea");
      try {
        await updateCommunityPost(editPostForm.dataset.editPostForm, {
          body: textarea?.value || "",
          kind: editDraft?.kind,
          file: editDraft?.file || null,
          removeImage: Boolean(editDraft?.removeImage && !editDraft?.file),
        });
        editPostId = null;
        clearEditDraft();
        await loadPosts({ quiet: true });
      } catch (err) {
        setError(err.message);
      }
      return;
    }

    const editReplyForm = e.target.closest("[data-edit-reply-form]");
    if (editReplyForm) {
      e.preventDefault();
      const textarea = editReplyForm.querySelector("textarea");
      try {
        await updateCommunityReply(
          editReplyForm.dataset.editReplyForm,
          textarea?.value || ""
        );
        editReplyId = null;
        await loadPosts({ quiet: true });
      } catch (err) {
        setError(err.message);
      }
      return;
    }

    const replyForm = e.target.closest("[data-reply-form]");
    if (!replyForm) return;
    e.preventDefault();
    const field = replyForm.querySelector("input, textarea");
    const btn = replyForm.querySelector('button[type="submit"]');
    if (btn) btn.disabled = true;
    try {
      await addCommunityReply(
        replyForm.dataset.replyForm,
        field?.value || "",
        replyTarget?.parentId || null
      );
      replyTarget = null;
      await loadPosts({ quiet: true });
    } catch (err) {
      setError(err.message);
      if (btn) btn.disabled = false;
    }
  });

  function openPhoto(url) {
    if (!url) return;
    const overlay = document.createElement("div");
    overlay.className = "community-lightbox";
    overlay.innerHTML = `
      <button type="button" class="community-lightbox__close" aria-label="Close photo">Close</button>
      <img src="${escapeHtml(url)}" alt="" />
    `;
    const close = () => overlay.remove();
    overlay.addEventListener("click", (ev) => {
      if (ev.target === overlay || ev.target.closest(".community-lightbox__close")) {
        close();
      }
    });
    document.body.appendChild(overlay);
  }

  try {
    const user = await getUser();
    meId = user?.id || null;
    if (user) {
      const profile = await resolveUserProfile(user);
      meName = profile.name || "You";
      meAvatar = profile.avatar || null;
      const slot = root.querySelector("#community-me-avatar");
      if (slot) slot.innerHTML = avatarHtml(meName, meAvatar);
      firstName = String(meName).trim().split(/\s+/)[0] || "";
    }
  } catch {
    meId = null;
  }

  paintComposeKind();
  growBody();
  await loadPosts();
  unsub = subscribeCommunity(() => {
    if (!gone && !editPostId && !editReplyId) loadPosts({ quiet: true });
  });

  return {
    suspend() {},
    resume() {
      if (!editPostId && !editReplyId) loadPosts({ quiet: true });
    },
    unmount() {
      gone = true;
      unsub?.();
      unsub = null;
      clearPhoto();
      clearEditDraft();
      closePhotoEditor();
      window.clearTimeout(reactHoldTimer);
      document.querySelectorAll(".community-lightbox").forEach((el) => el.remove());
    },
  };
}
