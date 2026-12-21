const ENABLED_KEY = "lantaw-chat-heads-enabled";
const GRANTED_KEY = "lantaw-chat-heads-granted";
const ASKED_KEY = "lantaw-chat-heads-asked";

export const CHAT_HEADS_PREF_EVENT = "lantaw:chat-heads-pref";

function readFlag(key) {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writeFlag(key, on) {
  try {
    localStorage.setItem(key, on ? "1" : "0");
  } catch {
    /* ignore */
  }
}

function emitPref() {
  window.dispatchEvent(new CustomEvent(CHAT_HEADS_PREF_EVENT));
}

export function chatHeadsGranted() {
  return readFlag(GRANTED_KEY);
}

export function chatHeadsAsked() {
  return readFlag(ASKED_KEY);
}

export function chatHeadsEnabled() {
  return chatHeadsGranted() && readFlag(ENABLED_KEY);
}

export function chatHeadsStatusLabel() {
  return chatHeadsEnabled() ? "On" : "Off";
}

export function markChatHeadsAsked() {
  writeFlag(ASKED_KEY, true);
}

export function grantChatHeads() {
  writeFlag(ASKED_KEY, true);
  writeFlag(GRANTED_KEY, true);
  writeFlag(ENABLED_KEY, true);
  emitPref();
}

export function setChatHeadsEnabled(on) {
  if (on && !chatHeadsGranted()) return false;
  writeFlag(ENABLED_KEY, Boolean(on));
  emitPref();
  return true;
}
