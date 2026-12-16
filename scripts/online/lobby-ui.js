import { brOnline, sanitizePlayerName } from "./game-sync.js";

// Google Material Symbols Rounded SVG paths (24x24 viewBox)
const MATERIAL_ICONS = {
	basketball: "M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm7.93 9h-2.95a15.8 15.8 0 0 0-1.39-5.93A8.03 8.03 0 0 1 19.93 11zM12 4.07c.95 1.38 1.69 3.92 1.93 6.93h-3.86c.24-3.01.98-5.55 1.93-6.93zM8.41 5.07A15.8 15.8 0 0 0 7.02 11H4.07a8.03 8.03 0 0 1 4.34-5.93zM4.07 13h2.95c.19 2.2.72 4.24 1.39 5.93A8.03 8.03 0 0 1 4.07 13zM12 19.93c-.95-1.38-1.69-3.92-1.93-6.93h3.86c-.24 3.01-.98 5.55-1.93 6.93zm3.59-1a15.8 15.8 0 0 0 1.39-5.93h2.95a8.03 8.03 0 0 1-4.34 5.93z",
	rooms: "M14 6v15H3v-2h2V3h9v1h5v15h2v2h-7v-2h3V6h-3zm-4 5v2h2v-2h-2z",
	friends: "M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5s-3 1.34-3 3 1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z",
	rankings: "M19 5h-2V3H7v2H5c-1.1 0-2 .9-2 2v1c0 2.55 1.92 4.63 4.39 4.94.63 1.5 1.98 2.63 3.61 2.96V19H7v2h10v-2h-4v-3.1c1.63-.33 2.98-1.46 3.61-2.96C19.08 12.63 21 10.55 21 8V7c0-1.1-.9-2-2-2zM5 8V7h2v3.82C5.84 10.4 5 9.3 5 8zm14 0c0 1.3-.84 2.4-2 2.82V7h2v1z",
	history: "M13 3a9 9 0 0 0-9 9H1l3.89 3.89.07.14L9 12H6c0-3.87 3.13-7 7-7s7 3.13 7 7-3.13 7-7 7c-1.93 0-3.68-.79-4.94-2.06l-1.42 1.42A8.954 8.954 0 0 0 13 21a9 9 0 0 0 0-18zm-1 5v5l4.28 2.54.72-1.21-3.5-2.08V8H12z",
	volume_up: "M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 7.97v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z",
	volume_down: "M18.5 12A4.5 4.5 0 0 0 16 7.97v8.05c1.48-.73 2.5-2.25 2.5-4.02zM5 9v6h4l5 5V4L9 9H5z",
	volume_off: "M16.5 12A4.5 4.5 0 0 0 14 7.97v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51A8.796 8.796 0 0 0 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3 3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06a8.99 8.99 0 0 0 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4 9.91 6.09 12 8.18V4z",
	fullscreen: "M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z",
	smartphone: "M17 1.01 7 1c-1.1 0-2 .9-2 2v18c0 1.1.9 2 2 2h10c1.1 0 2-.9 2-2V3c0-1.1-.9-1.99-2-1.99zM17 19H7V5h10v14z",
	desktop: "M21 2H3c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h7l-2 3v1h8v-1l-2-3h7c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm0 12H3V4h18v10z",
	visibility: "M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z",
	visibility_off: "M12 7c2.76 0 5 2.24 5 5 0 .65-.13 1.26-.36 1.83l2.92 2.92c1.51-1.26 2.7-2.89 3.43-4.75-1.73-4.39-6-7.5-11-7.5-1.4 0-2.74.25-3.98.7l2.16 2.16C10.74 7.13 11.35 7 12 7zM2 4.27l2.28 2.28.46.46A11.804 11.804 0 0 0 1 12c1.73 4.39 6 7.5 11 7.5 1.55 0 3.03-.3 4.38-.84l.42.42L19.73 22 21 20.73 3.27 3 2 4.27zM7.53 9.8l1.55 1.55c-.05.21-.08.43-.08.65 0 1.66 1.34 3 3 3 .22 0 .44-.03.65-.08l1.55 1.55c-.67.33-1.41.53-2.2.53-2.76 0-5-2.24-5-5 0-.79.2-1.53.53-2.2zm4.31-.78 3.15 3.15.02-.16c0-1.66-1.34-3-3-3l-.17.01z",
	close: "M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z",
	delete: "M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z",
	dark_mode: "M12 3a9 9 0 1 0 9 9c0-.46-.04-.92-.1-1.36a5.389 5.389 0 0 1-4.4 2.26 5.403 5.403 0 0 1-3.14-9.8c-.44-.06-.9-.1-1.36-.1z",
	light_mode: "M12 7c-2.76 0-5 2.24-5 5s2.24 5 5 5 5-2.24 5-5-2.24-5-5-5zM2 13h2c.55 0 1-.45 1-1s-.45-1-1-1H2c-.55 0-1 .45-1 1s.45 1 1 1zm18 0h2c.55 0 1-.45 1-1s-.45-1-1-1h-2c-.55 0-1 .45-1 1s.45 1 1 1zM11 2v2c0 .55.45 1 1 1s1-.45 1-1V2c0-.55-.45-1-1-1s-1 .45-1 1zm0 18v2c0 .55.45 1 1 1s1-.45 1-1v-2c0-.55-.45-1-1-1s-1 .45-1 1zM5.99 4.58a.996.996 0 0 0-1.41 0 .996.996 0 0 0 0 1.41l1.06 1.06c.39.39 1.03.39 1.41 0s.39-1.03 0-1.41L5.99 4.58zm12.37 12.37a.996.996 0 0 0-1.41 0 .996.996 0 0 0 0 1.41l1.06 1.06c.39.39 1.03.39 1.41 0a.996.996 0 0 0 0-1.41l-1.06-1.06zm1.06-10.96a.996.996 0 0 0 0-1.41.996.996 0 0 0-1.41 0l-1.06 1.06c-.39.39-.39 1.03 0 1.41s1.03.39 1.41 0l1.06-1.06zM7.05 18.36a.996.996 0 0 0 0-1.41.996.996 0 0 0-1.41 0l-1.06 1.06c-.39.39-.39 1.03 0 1.41s1.03.39 1.41 0l1.06-1.06z"
};

const TWEMOJI_HEX = {
	"😂": "1f602",
	"🔥": "1f525",
	"👏": "1f44f",
	"😱": "1f631",
	"😭": "1f62d",
	"😎": "1f60e"
};

const CHIP_CONFIGS = {
	chars: [
		{ id: -1, label: "Normal" },
		{ id: 0, label: "Big Head" },
		{ id: 1, label: "Small Head" },
		{ id: 2, label: "Business" }
	],
	arms: [
		{ id: 0, label: "Normal" },
		{ id: 1, label: "Short" },
		{ id: 2, label: "Long" }
	],
	courts: [
		{ id: 0, label: "City" },
		{ id: 1, label: "Snow" },
		{ id: 2, label: "Beach" },
		{ id: 3, label: "Indoor" }
	],
	balls: [
		{ id: -1, label: "Normal" },
		{ id: 0, label: "Heavy" },
		{ id: 1, label: "Light" },
		{ id: 2, label: "2x Point" }
	],
	hoops: [
		{ id: -1, label: "Normal" },
		{ id: 0, label: "Tall" },
		{ id: 1, label: "Short" },
		{ id: 2, label: "Large" }
	]
};

function createSvgIcon(name, size = 20) {
	const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
	svg.setAttribute("viewBox", "0 0 24 24");
	svg.setAttribute("width", String(size));
	svg.setAttribute("height", String(size));
	svg.setAttribute("fill", "currentColor");
	svg.setAttribute("aria-hidden", "true");
	svg.classList.add("ui-icon");
	const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
	p.setAttribute("d", MATERIAL_ICONS[name] || MATERIAL_ICONS.basketball);
	svg.appendChild(p);
	return svg;
}

function setIconContent(el, name, size = 20) {
	if (!el) return;
	el.textContent = "";
	el.appendChild(createSvgIcon(name, size));
}

function createFlagNode(countryCode) {
	const cc = String(countryCode || "").trim().toLowerCase();
	if (/^[a-z]{2}$/.test(cc)) {
		const img = document.createElement("img");
		img.className = "flag-img";
		img.src = `https://flagcdn.com/w40/${cc}.png`;
		img.srcset = `https://flagcdn.com/w80/${cc}.png 2x`;
		img.width = 20;
		img.height = 15;
		img.alt = cc.toUpperCase();
		img.addEventListener("error", () => {
			const span = document.createElement("span");
			span.className = "flag-fallback";
			span.textContent = cc.toUpperCase();
			img.replaceWith(span);
		}, { once: true });
		return img;
	}
	const badge = document.createElement("span");
	badge.className = "flag-fallback";
	badge.textContent = "GL";
	return badge;
}

function createEmoteNode(emoji) {
	const hex = TWEMOJI_HEX[emoji];
	if (hex) {
		const img = document.createElement("img");
		img.className = "twemoji-img";
		img.src = `https://cdn.jsdelivr.net/gh/jdecked/twemoji@latest/assets/svg/${hex}.svg`;
		img.alt = emoji;
		img.width = 22;
		img.height = 22;
		img.addEventListener("error", () => {
			const s = document.createElement("span");
			s.textContent = emoji;
			img.replaceWith(s);
		}, { once: true });
		return img;
	}
	const span = document.createElement("span");
	span.textContent = emoji;
	return span;
}

// DOM Refs
const authGate = document.getElementById("auth-gate");
const gateLoading = document.getElementById("gate-loading");
const gateForms = document.getElementById("gate-forms");
const authTabs = [
	document.getElementById("auth-tab-signin"),
	document.getElementById("auth-tab-signup")
];
const signinForm = document.getElementById("signin-form");
const signupForm = document.getElementById("signup-form");
const signinUsername = document.getElementById("signin-username");
const signinPassword = document.getElementById("signin-password");
const signinError = document.getElementById("signin-error");
const signupUsername = document.getElementById("signup-username");
const signupNickname = document.getElementById("signup-nickname");
const signupPassword = document.getElementById("signup-password");
const signupError = document.getElementById("signup-error");
const guestEntryForm = document.getElementById("guest-entry-form");
const guestNameInput = document.getElementById("guest-name-input");

const appShell = document.getElementById("app-shell");
const bottomNav = document.getElementById("bottom-nav");
const navButtons = {
	play: document.getElementById("nav-play"),
	friends: document.getElementById("nav-friends"),
	rankings: document.getElementById("nav-rankings"),
	history: document.getElementById("nav-history")
};
const pages = {
	play: document.getElementById("page-play"),
	friends: document.getElementById("page-friends"),
	rankings: document.getElementById("page-rankings"),
	history: document.getElementById("page-history")
};

const gateThemeBtn = document.getElementById("gate-theme-btn");
const lobbyThemeBtn = document.getElementById("lobby-theme-btn");
const themeChoiceBtns = Array.from(document.querySelectorAll(".theme-choice-btn"));
const colorSchemeMeta = document.querySelector('meta[name="color-scheme"]');
const darkMql = window.matchMedia("(prefers-color-scheme: dark)");
const serverStatusPill = document.getElementById("server-status-pill");
const serverPingText = document.getElementById("server-ping-text");
const lobbyVolBtn = document.getElementById("lobby-vol-btn");
const lobbyVolPopover = document.getElementById("lobby-vol-popover");
const lobbyMuteBtn = document.getElementById("lobby-mute-btn");
const lobbyVolumeSlider = document.getElementById("lobby-volume-slider");
const lobbyVolPct = document.getElementById("lobby-vol-pct");
const installPwaBtn = document.getElementById("install-pwa-btn");
const accountBtn = document.getElementById("account-btn");

const toastBanner = document.getElementById("toast-banner");
const toastText = document.getElementById("toast-text");
const toastActions = document.getElementById("toast-actions");
const toastAcceptBtn = document.getElementById("toast-accept-btn");
const toastDeclineBtn = document.getElementById("toast-decline-btn");

const createRoomBtn = document.getElementById("create-room-btn");
const joinPinForm = document.getElementById("join-pin-form");
const pinInput = document.getElementById("pin-input");
const guestProfileCard = document.getElementById("guest-profile-card");
const guestRenameForm = document.getElementById("guest-rename-form");
const playerNameInput = document.getElementById("player-name-input");
const guestSigninCta = document.getElementById("guest-signin-cta");

const roomsCountBadge = document.getElementById("rooms-count-badge");
const roomsListEl = document.getElementById("rooms-list");

const addFriendForm = document.getElementById("add-friend-form");
const addFriendInput = document.getElementById("add-friend-input");
const friendRequestsCard = document.getElementById("friend-requests-card");
const friendRequestsList = document.getElementById("friend-requests-list");
const friendsCountBadge = document.getElementById("friends-count-badge");
const friendsListEl = document.getElementById("friends-list");

const myRankBanner = document.getElementById("my-rank-banner");
const myRankNum = document.getElementById("my-rank-num");
const myRankName = document.getElementById("my-rank-name");
const myRankTier = document.getElementById("my-rank-tier");
const myRankRecord = document.getElementById("my-rank-record");
const myRankWr = document.getElementById("my-rank-wr");
const rankProgressLabel = document.getElementById("rank-progress-label");
const rankProgressPct = document.getElementById("rank-progress-pct");
const rankTierProgress = document.getElementById("rank-tier-progress");
const rankTiersGrid = document.getElementById("rank-tiers-grid");
const rankingsListEl = document.getElementById("rankings-list");
const historyListEl = document.getElementById("history-list");

// Room
const viewRoom = document.getElementById("view-room");
const roomLeaveBtn = document.getElementById("room-leave-btn");
const roomPinBadge = document.getElementById("room-pin-badge");
const copyPinBtn = document.getElementById("copy-pin-btn");
const copyLinkBtn = document.getElementById("copy-link-btn");
const joinRequestsBar = document.getElementById("join-requests-bar");
const joinRequestsList = document.getElementById("join-requests-list");
const roomSlotEls = [
	document.getElementById("room-slot-0"),
	document.getElementById("room-slot-1")
];
const spectatorsCountBadge = document.getElementById("spectators-count-badge");
const switchSeatBtn = document.getElementById("switch-seat-btn");
const roomSpectatorsList = document.getElementById("room-spectators-list");

const settingsLockNote = document.getElementById("settings-lock-note");
const winscoreDec = document.getElementById("winscore-dec");
const winscoreInc = document.getElementById("winscore-inc");
const winscoreValue = document.getElementById("winscore-value");
const scorePresetBtns = Array.from(document.querySelectorAll(".score-preset"));
const chipGroups = {
	chars: document.getElementById("chips-chars"),
	arms: document.getElementById("chips-arms"),
	courts: document.getElementById("chips-courts"),
	balls: document.getElementById("chips-balls"),
	hoops: document.getElementById("chips-hoops")
};
const roomStatus = document.getElementById("room-status");
const startMatchBtn = document.getElementById("start-match-btn");
const readyToggleBtn = document.getElementById("ready-toggle-btn");

// In-Game HUD
const onlineHud = document.getElementById("online-hud");
const hudRole = document.getElementById("hud-role");
const hudNet = document.getElementById("hud-net");
const hudVolBtn = document.getElementById("hud-vol-btn");
const hudVolPopover = document.getElementById("hud-vol-popover");
const hudMuteBtn = document.getElementById("hud-mute-btn");
const hudVolumeSlider = document.getElementById("hud-volume-slider");
const hudFsBtn = document.getElementById("hud-fs-btn");
const leaveMatchBtn = document.getElementById("leave-match-btn");
const emoteBar = document.getElementById("emote-bar");

const playerNameLayer = document.getElementById("player-name-layer");
const nameTagEls = [
	document.getElementById("tag-p1"),
	document.getElementById("tag-p2"),
	document.getElementById("tag-p3"),
	document.getElementById("tag-p4")
];
const emoteLeftEl = document.getElementById("emote-left");
const emoteRightEl = document.getElementById("emote-right");
const lastTagTexts = ["", "", "", ""];
const lastTagClasses = ["", "", "", ""];
const lastTagPos = [
	{ x: NaN, y: NaN },
	{ x: NaN, y: NaN },
	{ x: NaN, y: NaN },
	{ x: NaN, y: NaN }
];
let lastLeftEmote = "";
let lastRightEmote = "";

// Modals
const profileDialog = document.getElementById("profile-dialog");
const profileCloseBtn = document.getElementById("profile-close-btn");
const profileNicknameEl = document.getElementById("profile-nickname");
const profileUsernameEl = document.getElementById("profile-username");
const profileTierEl = document.getElementById("profile-tier");
const profileWinsEl = document.getElementById("profile-wins");
const profileLossesEl = document.getElementById("profile-losses");
const profileWinrateEl = document.getElementById("profile-winrate");
const profileNicknameForm = document.getElementById("profile-nickname-form");
const profileNicknameInput = document.getElementById("profile-nickname-input");
const logoutBtn = document.getElementById("logout-btn");

const inviteDialog = document.getElementById("invite-dialog");
const inviteCloseBtn = document.getElementById("invite-close-btn");
const inviteFriendsList = document.getElementById("invite-friends-list");

const pauseDialog = document.getElementById("pause-dialog");
const pauseMessage = document.getElementById("pause-message");
const pauseLeaveBtn = document.getElementById("pause-leave-btn");

const gameoverDialog = document.getElementById("gameover-dialog");
const gameoverTitle = document.getElementById("gameover-title");
const gameoverScore = document.getElementById("gameover-score");
const gameoverStatus = document.getElementById("gameover-status");
const rematchBtn = document.getElementById("rematch-btn");
const backRoomBtn = document.getElementById("back-room-btn");
const backLobbyBtn = document.getElementById("back-lobby-btn");

const errorDialog = document.getElementById("error-dialog");
const errorMessage = document.getElementById("error-message");
const errorOkBtn = document.getElementById("error-ok-btn");

let currentNavPage = "play";
let toastTimer = null;
let pendingInvitePin = "";
let pendingRequests = [];
let deferredInstallPrompt = null;
let lastNonZeroVolume = 0.8;
let lastRenderedSettingsKey = "";

// Populate static Material & Twemoji icons once
navButtons.play.querySelector(".nav-icon").appendChild(createSvgIcon("basketball", 22));
navButtons.friends.querySelector(".nav-icon").appendChild(createSvgIcon("friends", 22));
navButtons.rankings.querySelector(".nav-icon").appendChild(createSvgIcon("rankings", 22));
navButtons.history.querySelector(".nav-icon").appendChild(createSvgIcon("history", 22));
for (const slot of document.querySelectorAll(".theme-icon-slot")) {
	setIconContent(slot, slot.dataset.icon, 20);
}
setIconContent(hudFsBtn, "fullscreen", 18);
setIconContent(profileCloseBtn, "close", 20);
setIconContent(inviteCloseBtn, "close", 20);
for (const btn of document.querySelectorAll(".toggle-pw")) {
	setIconContent(btn, "visibility", 18);
}
for (const btn of document.querySelectorAll(".emote-btn")) {
	btn.appendChild(createEmoteNode(btn.dataset.emoji));
}

function formatPin(pin) {
	const s = String(pin || "").trim();
	return s.length === 6 ? `${s.slice(0, 3)} ${s.slice(3)}` : s;
}

function setDeviceChip(el, dev) {
	if (!el) return;
	el.textContent = "";
	el.appendChild(createSvgIcon(dev === "Mobile" ? "smartphone" : "desktop", 14));
	const s = document.createElement("span");
	s.textContent = dev === "Mobile" ? "Mobile" : "Desktop";
	el.appendChild(s);
}

function timeAgo(ts) {
	const sec = Math.max(1, Math.floor((Date.now() - Number(ts || 0)) / 1000));
	if (sec < 60) return `${sec}s`;
	const min = Math.floor(sec / 60);
	if (min < 60) return `${min}m`;
	const hr = Math.floor(min / 60);
	if (hr < 24) return `${hr}h`;
	return `${Math.floor(hr / 24)}d`;
}

function syncSliderCSS(slider) {
	if (!slider) return;
	slider.style.setProperty("--attr-min", slider.min || "0");
	slider.style.setProperty("--attr-max", slider.max || "100");
	slider.style.setProperty("--control-value", slider.value);
}

function setVolumeUI(vol01) {
	const pct = Math.round(Math.max(0, Math.min(1, vol01)) * 100);
	const muted = pct <= 0;
	if (!muted) lastNonZeroVolume = vol01;
	for (const s of [lobbyVolumeSlider, hudVolumeSlider]) {
		if (!s) continue;
		if (Number(s.value) !== pct) s.value = String(pct);
		s.setAttribute("aria-valuetext", muted ? "Muted" : `${pct}%`);
		syncSliderCSS(s);
	}
	if (lobbyVolPct) lobbyVolPct.textContent = `${pct}%`;
	const iconName = muted ? "volume_off" : pct < 45 ? "volume_down" : "volume_up";
	setIconContent(lobbyVolBtn, iconName, 20);
	setIconContent(lobbyMuteBtn, iconName, 20);
	setIconContent(hudVolBtn, iconName, 18);
	setIconContent(hudMuteBtn, iconName, 18);
}

function showToast(msg, kind = "info", invitePin = "") {
	if (toastTimer) {
		clearTimeout(toastTimer);
		toastTimer = null;
	}
	toastText.textContent = msg;
	toastBanner.classList.toggle("is-error", kind === "error");
	pendingInvitePin = invitePin || "";
	toastActions.hidden = !pendingInvitePin;
	toastBanner.hidden = false;
	toastTimer = setTimeout(() => {
		toastBanner.hidden = true;
		pendingInvitePin = "";
	}, pendingInvitePin ? 12000 : 3800);
}

function copyText(text, btn, originalLabel) {
	if (navigator.clipboard && navigator.clipboard.writeText) {
		navigator.clipboard.writeText(text).then(() => {
			btn.textContent = "Copied";
			setTimeout(() => { btn.textContent = originalLabel; }, 1400);
		}).catch(() => {});
	}
}

function closeMatchModals() {
	if (pauseDialog.open) pauseDialog.close();
	if (gameoverDialog.open) gameoverDialog.close();
}

function showErrorPopup(msg) {
	errorMessage.textContent = msg || "Something went wrong.";
	if (!errorDialog.open) errorDialog.showModal();
	errorOkBtn.focus();
}

function showAuthGate(loading = false) {
	authGate.hidden = false;
	appShell.hidden = true;
	onlineHud.hidden = true;
	emoteBar.hidden = true;
	hideNameTags();
	closeMatchModals();
	gateLoading.hidden = !loading;
	gateForms.hidden = loading;
	if (!loading) {
		guestNameInput.value = brOnline.localName || "Player";
	}
}

function enterLobbyShell() {
	authGate.hidden = true;
	appShell.hidden = false;
	viewRoom.hidden = true;
	bottomNav.hidden = false;
	onlineHud.hidden = true;
	emoteBar.hidden = true;
	hideNameTags();
	closeMatchModals();
	updateAccountAccessUI();
	if (!brOnline.user && (currentNavPage === "friends" || currentNavPage === "history")) {
		currentNavPage = "play";
	}
	switchNavPage(currentNavPage);
}

function updateAccountAccessUI() {
	const authed = Boolean(brOnline.user);
	navButtons.friends.hidden = !authed;
	navButtons.history.hidden = !authed;
	guestProfileCard.hidden = authed;

	if (authed) {
		accountBtn.textContent = `${brOnline.user.nickname} · ${brOnline.user.wins}W`;
		accountBtn.prepend(createFlagNode(brOnline.countryCode));
		friendsCountBadge.textContent = String(brOnline.friendsData?.friends?.length || 0);
	} else {
		accountBtn.textContent = "Sign In";
		accountBtn.prepend(createFlagNode(brOnline.countryCode));
		playerNameInput.value = brOnline.localName || "Player";
	}
}

function switchNavPage(pageKey) {
	if (!brOnline.user && (pageKey === "friends" || pageKey === "history")) {
		pageKey = "play";
	}
	currentNavPage = pageKey;
	for (const [key, btn] of Object.entries(navButtons)) {
		if (key === pageKey) btn.setAttribute("aria-current", "page");
		else btn.removeAttribute("aria-current");
	}
	for (const [key, sec] of Object.entries(pages)) {
		sec.hidden = key !== pageKey;
	}
	if (pageKey === "play") brOnline.peer.refreshRooms();
	else if (pageKey === "friends" && brOnline.user) brOnline.fetchFriends().then(() => renderFriends(brOnline.friendsData));
	else if (pageKey === "rankings") refreshRankings();
	else if (pageKey === "history" && brOnline.user) refreshHistory();
}

function showRoomScreen(state) {
	authGate.hidden = true;
	appShell.hidden = false;
	for (const sec of Object.values(pages)) sec.hidden = true;
	bottomNav.hidden = true;
	viewRoom.hidden = false;
	onlineHud.hidden = true;
	emoteBar.hidden = true;
	hideNameTags();
	closeMatchModals();
	lastRenderedSettingsKey = "";
	updateRoomScreen(state);
}

function renderRoomsList(rooms, pendingPin = "") {
	const list = Array.isArray(rooms) ? rooms : [];
	roomsCountBadge.textContent = String(list.length);
	roomsListEl.textContent = "";

	if (list.length === 0) {
		const empty = document.createElement("div");
		empty.className = "empty-state";
		empty.textContent = "No open rooms right now";
		roomsListEl.appendChild(empty);
		return;
	}

	for (const r of list) {
		const row = document.createElement("div");
		row.className = "list-row";

		const main = document.createElement("div");
		main.className = "row-main";

		const title = document.createElement("div");
		title.className = "row-title";
		title.appendChild(createFlagNode(r.hostCountryCode));
		const nameSpan = document.createElement("span");
		nameSpan.className = "row-name";
		nameSpan.textContent = r.hostName;
		title.appendChild(nameSpan);
		if (r.hostTier && r.hostTier !== "Guest") {
			const tier = document.createElement("span");
			tier.className = "tier-badge";
			tier.textContent = r.hostTier;
			title.appendChild(tier);
		}

		const sub = document.createElement("div");
		sub.className = "row-sub";
		sub.appendChild(createSvgIcon(r.hostDevice === "Mobile" ? "smartphone" : "desktop", 14));
		const metaTxt = document.createElement("span");
		const pCount = Number(r.playerCount || 0);
		const sCount = Number(r.spectatorCount || 0);
		const maxSpec = Number(r.maxSpectators || 6);
		const specText = sCount > 0 ? ` · ${sCount} Watching` : "";
		metaTxt.textContent = `${r.hostDevice === "Mobile" ? "Mobile" : "Desktop"} · First to ${r.winScore} · ${pCount}/2 Players${specText}`;
		sub.appendChild(metaTxt);

		main.append(title, sub);

		const actions = document.createElement("div");
		actions.className = "row-actions";

		if (pendingPin === r.pin) {
			const btn = document.createElement("button");
			btn.type = "button";
			btn.className = "btn-sm btn-outline";
			btn.textContent = "Cancel";
			btn.addEventListener("click", () => brOnline.cancelPendingJoin());
			actions.appendChild(btn);
		} else if (r.status === "playing" || pCount >= 2 || r.status !== "waiting") {
			const specBtn = document.createElement("button");
			specBtn.type = "button";
			specBtn.className = "btn-sm";
			if (sCount >= maxSpec) {
				specBtn.classList.add("btn-ghost");
				specBtn.textContent = "Full";
				specBtn.disabled = true;
			} else {
				specBtn.classList.add("btn-secondary");
				specBtn.textContent = "Spectate";
				specBtn.addEventListener("click", () => brOnline.spectateRoom(r.pin, brOnline.localName));
			}
			actions.appendChild(specBtn);
		} else {
			if (sCount < maxSpec) {
				const watchBtn = document.createElement("button");
				watchBtn.type = "button";
				watchBtn.className = "btn-sm btn-outline";
				watchBtn.textContent = "Spectate";
				watchBtn.addEventListener("click", () => brOnline.spectateRoom(r.pin, brOnline.localName));
				actions.appendChild(watchBtn);
			}
			const reqBtn = document.createElement("button");
			reqBtn.type = "button";
			reqBtn.className = "btn-sm btn-primary";
			reqBtn.textContent = "Request";
			reqBtn.addEventListener("click", () => {
				brOnline.requestJoinRoom(r.pin, brOnline.localName);
				renderRoomsList(list, r.pin);
			});
			actions.appendChild(reqBtn);
		}

		row.append(main, actions);
		roomsListEl.appendChild(row);
	}
}

function renderFriends(data) {
	if (!brOnline.user) return;
	const friends = data?.friends || [];
	const incoming = data?.incoming || [];

	friendsCountBadge.textContent = String(friends.length);
	friendRequestsList.textContent = "";
	friendRequestsCard.hidden = incoming.length === 0;

	for (const req of incoming) {
		const row = document.createElement("div");
		row.className = "list-row";
		const main = document.createElement("div");
		main.className = "row-main";
		const t = document.createElement("div");
		t.className = "row-title";
		t.textContent = `${req.nickname} (@${req.username})`;
		main.appendChild(t);

		const actions = document.createElement("div");
		actions.className = "row-actions";
		const acc = document.createElement("button");
		acc.type = "button";
		acc.className = "btn-primary btn-xs";
		acc.textContent = "Accept";
		acc.addEventListener("click", async () => {
			await brOnline.respondFriendRequest(req.id, true);
			renderFriends(await brOnline.fetchFriends());
		});
		const dec = document.createElement("button");
		dec.type = "button";
		dec.className = "btn-outline btn-xs";
		dec.textContent = "Decline";
		dec.addEventListener("click", async () => {
			await brOnline.respondFriendRequest(req.id, false);
			renderFriends(await brOnline.fetchFriends());
		});
		actions.append(acc, dec);
		row.append(main, actions);
		friendRequestsList.appendChild(row);
	}

	friendsListEl.textContent = "";
	if (friends.length === 0) {
		const empty = document.createElement("div");
		empty.className = "empty-state";
		empty.textContent = "No friends added yet";
		friendsListEl.appendChild(empty);
		return;
	}

	for (const f of friends) {
		const row = document.createElement("div");
		row.className = "list-row";

		const main = document.createElement("div");
		main.className = "row-main";
		const title = document.createElement("div");
		title.className = "row-title";
		const dot = document.createElement("span");
		dot.className = `online-dot ${f.online ? "is-on" : ""}`;
		title.appendChild(dot);
		if (f.online && f.countryCode) title.appendChild(createFlagNode(f.countryCode));
		const nameSpan = document.createElement("span");
		nameSpan.className = "row-name";
		nameSpan.textContent = f.nickname;
		const tier = document.createElement("span");
		tier.className = "tier-badge";
		tier.textContent = f.tier;
		title.append(nameSpan, tier);

		const sub = document.createElement("div");
		sub.className = "row-sub";
		sub.textContent = `@${f.username} · ${f.wins}W-${f.losses}L · ${f.online ? "Online" : "Offline"}`;
		main.append(title, sub);

		const actions = document.createElement("div");
		actions.className = "row-actions";
		if (f.online) {
			const inv = document.createElement("button");
			inv.type = "button";
			inv.className = "btn-secondary btn-xs";
			inv.textContent = "Invite";
			inv.addEventListener("click", () => {
				if (brOnline.phase !== "room") {
					brOnline.createLobby(brOnline.localName);
					setTimeout(() => brOnline.inviteFriend(f.id), 350);
				} else {
					brOnline.inviteFriend(f.id);
				}
			});
			actions.appendChild(inv);
		}
		const rem = document.createElement("button");
		rem.type = "button";
		rem.className = "btn-danger-outline btn-xs icon-only-btn";
		rem.setAttribute("aria-label", `Remove ${f.nickname}`);
		setIconContent(rem, "delete", 16);
		rem.addEventListener("click", async () => {
			await brOnline.removeFriend(f.id);
			renderFriends(await brOnline.fetchFriends());
		});
		actions.appendChild(rem);
		row.append(main, actions);
		friendsListEl.appendChild(row);
	}
}

const DEFAULT_TIERS = [
	{ name: "Rookie", minWins: 0 },
	{ name: "Bronze", minWins: 3 },
	{ name: "Silver", minWins: 8 },
	{ name: "Gold", minWins: 15 },
	{ name: "Platinum", minWins: 25 },
	{ name: "Diamond", minWins: 40 },
	{ name: "Master", minWins: 60 }
];

function renderTiersCard(tiers, me) {
	if (!rankTiersGrid) return;
	const list = Array.isArray(tiers) && tiers.length ? tiers : DEFAULT_TIERS;
	rankTiersGrid.textContent = "";
	const myWins = me ? (me.wins | 0) : -1;
	for (const t of list) {
		const chip = document.createElement("div");
		const isCurrent = Boolean(me && me.tier === t.name);
		const isUnlocked = Boolean(me && myWins >= t.minWins);
		chip.className = `tier-step-chip${isUnlocked ? " is-unlocked" : ""}${isCurrent ? " is-current" : ""}`;
		const nameEl = document.createElement("span");
		nameEl.className = "tier-step-name";
		nameEl.textContent = t.name;
		const reqEl = document.createElement("span");
		reqEl.className = "tier-step-req";
		reqEl.textContent = t.minWins === 0 ? "0+ wins" : `${t.minWins}+ wins`;
		chip.append(nameEl, reqEl);
		rankTiersGrid.appendChild(chip);
	}
}

async function refreshRankings() {
	const res = await brOnline.fetchLeaderboard();
	renderTiersCard(res?.tiers, res?.me);
	rankingsListEl.textContent = "";
	if (!res.ok || !Array.isArray(res.top) || res.top.length === 0) {
		myRankBanner.hidden = true;
		const empty = document.createElement("div");
		empty.className = "empty-state";
		empty.textContent = "No ranked players yet";
		rankingsListEl.appendChild(empty);
		return;
	}

	if (res.me) {
		const me = res.me;
		myRankBanner.hidden = false;
		myRankNum.textContent = `#${me.rank}`;
		myRankName.textContent = me.nickname || me.username;
		myRankTier.textContent = me.tier;
		myRankRecord.textContent = `${me.wins}W-${me.losses}L`;
		myRankWr.textContent = `${me.winRate}%`;
		if (me.nextTier) {
			const base = me.tierMinWins | 0;
			const span = Math.max(1, me.nextTier.minWins - base);
			const cur = Math.max(0, me.wins - base);
			const pct = Math.min(100, Math.round((cur / span) * 100));
			rankProgressLabel.textContent = `${me.wins} / ${me.nextTier.minWins} wins · ${me.nextTier.winsNeeded} more for ${me.nextTier.name}`;
			rankProgressPct.textContent = `${pct}%`;
			rankTierProgress.max = span;
			rankTierProgress.value = Math.min(span, cur);
		} else {
			rankProgressLabel.textContent = `${me.wins} wins · Top tier reached`;
			rankProgressPct.textContent = "MAX";
			rankTierProgress.max = 100;
			rankTierProgress.value = 100;
		}
	} else {
		myRankBanner.hidden = true;
	}

	for (const item of res.top) {
		const row = document.createElement("div");
		row.className = "list-row";
		const main = document.createElement("div");
		main.className = "row-main";
		const title = document.createElement("div");
		title.className = "row-title";
		const rNum = document.createElement("span");
		rNum.textContent = `#${item.rank}`;
		const name = document.createElement("span");
		name.className = "row-name";
		name.textContent = item.nickname;
		const tier = document.createElement("span");
		tier.className = "tier-badge";
		tier.textContent = item.tier;
		title.append(rNum, name, tier);

		const sub = document.createElement("div");
		sub.className = "row-sub";
		sub.textContent = `@${item.username} · ${item.wins}W-${item.losses}L`;
		main.append(title, sub);

		const wrBadge = document.createElement("span");
		wrBadge.className = "rank-wr-pill";
		wrBadge.textContent = `${item.winRate}%`;
		row.append(main, wrBadge);
		rankingsListEl.appendChild(row);
	}
}

async function refreshHistory() {
	if (!brOnline.user) return;
	const res = await brOnline.fetchHistory();
	historyListEl.textContent = "";
	const list = res?.history || [];
	if (list.length === 0) {
		const empty = document.createElement("div");
		empty.className = "empty-state";
		empty.textContent = "No matches played yet";
		historyListEl.appendChild(empty);
		return;
	}

	for (const m of list) {
		const row = document.createElement("div");
		row.className = "list-row";
		const main = document.createElement("div");
		main.className = "row-main";
		const title = document.createElement("div");
		title.className = "row-title";
		const badge = document.createElement("span");
		badge.className = `result-badge ${m.won ? "is-win" : "is-loss"}`;
		badge.textContent = m.won ? "WIN" : "LOSS";
		const name = document.createElement("span");
		name.className = "row-name";
		name.textContent = `${m.yourScore} — ${m.oppScore} vs ${m.oppName}`;
		title.append(badge, name);

		const sub = document.createElement("div");
		sub.className = "row-sub";
		sub.textContent = `First to ${m.winScore}${m.forfeit ? " · Forfeit" : ""} · ${timeAgo(m.playedAt)} ago`;
		main.append(title, sub);
		row.appendChild(main);
		historyListEl.appendChild(row);
	}
}

function renderRoomSettings(settings, isHost) {
	const s = settings || brOnline.roomSettings;
	const keySig = `${isHost}:${JSON.stringify(s)}`;
	if (keySig === lastRenderedSettingsKey) return;
	lastRenderedSettingsKey = keySig;

	winscoreValue.textContent = String(s.winScore || 5);
	winscoreDec.disabled = !isHost || s.winScore <= 1;
	winscoreInc.disabled = !isHost || s.winScore >= 20;
	settingsLockNote.textContent = isHost ? "Host controls" : "Host sets rules";

	for (const btn of scorePresetBtns) {
		const val = Number(btn.dataset.score);
		btn.classList.toggle("is-active", val === s.winScore);
		btn.disabled = !isHost;
	}

	for (const [key, container] of Object.entries(chipGroups)) {
		if (!container) continue;
		const activeSet = new Set(Array.isArray(s[key]) ? s[key] : []);
		container.textContent = "";
		for (const opt of CHIP_CONFIGS[key]) {
			const chip = document.createElement("button");
			chip.type = "button";
			chip.className = `chip-btn ${activeSet.has(opt.id) ? "is-active" : ""}`;
			chip.textContent = opt.label;
			chip.disabled = !isHost;
			if (isHost) {
				chip.addEventListener("click", () => {
					const current = new Set(brOnline.roomSettings[key] || []);
					if (current.has(opt.id)) {
						if (current.size <= 1) return;
						current.delete(opt.id);
					} else {
						current.add(opt.id);
					}
					brOnline.updateSettings({ ...brOnline.roomSettings, [key]: Array.from(current) });
				});
			}
			container.appendChild(chip);
		}
	}
}

function renderJoinRequests() {
	const isHost = brOnline.isHost;
	joinRequestsList.textContent = "";
	joinRequestsBar.hidden = !isHost || pendingRequests.length === 0;
	if (!isHost) return;

	for (const req of pendingRequests) {
		const item = document.createElement("div");
		item.className = "request-item";
		const p = req.player || {};
		item.appendChild(createFlagNode(p.countryCode));
		const txt = document.createElement("span");
		txt.textContent = `${p.name || "Player"} · ${p.device === "Mobile" ? "Mobile" : "Desktop"} · ${p.rttMs || 0} ms`;
		const acc = document.createElement("button");
		acc.type = "button";
		acc.className = "btn-primary btn-xs";
		acc.textContent = "Accept";
		acc.addEventListener("click", () => {
			pendingRequests = pendingRequests.filter((r) => r.requestId !== req.requestId);
			renderJoinRequests();
			brOnline.respondJoinRequest(req.requestId, true);
		});
		const dec = document.createElement("button");
		dec.type = "button";
		dec.className = "btn-danger-outline btn-xs";
		dec.textContent = "Deny";
		dec.addEventListener("click", () => {
			pendingRequests = pendingRequests.filter((r) => r.requestId !== req.requestId);
			renderJoinRequests();
			brOnline.respondJoinRequest(req.requestId, false);
		});
		item.append(txt, acc, dec);
		joinRequestsList.appendChild(item);
	}
}

function renderPlayerSlot(slotEl, slotIdx, player, state) {
	if (!slotEl) return;
	slotEl.textContent = "";
	const isHost = Boolean(state.isHost);
	const head = document.createElement("div");
	head.className = "slot-head";

	const badges = document.createElement("div");
	badges.className = "slot-role-badges";

	if (player) {
		const isMe = player.id === state.myId;
		if (player.isHost) {
			const hb = document.createElement("span");
			hb.className = "slot-role-badge is-host";
			hb.textContent = isMe ? "Host (You)" : "Host";
			badges.appendChild(hb);
		} else {
			const rb = document.createElement("span");
			rb.className = `slot-role-badge ${player.ready ? "is-ready" : ""}`;
			const rTxt = player.ready ? "Ready" : "Not Ready";
			rb.textContent = isMe ? `${rTxt} (You)` : rTxt;
			badges.appendChild(rb);
		}
		const ping = document.createElement("span");
		ping.className = "ping-chip";
		ping.dataset.pingId = player.id;
		ping.textContent = `${player.rttMs || 0} ms`;
		head.append(badges, ping);

		const ident = document.createElement("div");
		ident.className = "slot-identity";
		const fs = document.createElement("span");
		fs.className = "flag-slot";
		fs.appendChild(createFlagNode(player.countryCode));
		const nm = document.createElement("strong");
		nm.className = "slot-name";
		nm.textContent = player.name || `Player ${slotIdx + 1}`;
		ident.append(fs, nm);

		const meta = document.createElement("div");
		meta.className = "slot-meta";
		const dev = document.createElement("span");
		dev.className = "meta-chip";
		setDeviceChip(dev, player.device);
		const tier = document.createElement("span");
		tier.className = "meta-chip";
		tier.textContent = player.tier && player.tier !== "Guest" ? `${player.tier} (${player.wins || 0}W)` : "Guest";
		meta.append(dev, tier);

		if (isHost && !isMe) {
			const kickBtn = document.createElement("button");
			kickBtn.type = "button";
			kickBtn.className = "btn-danger-outline btn-xs";
			kickBtn.textContent = "Kick";
			kickBtn.addEventListener("click", () => brOnline.kickMember(player.id));
			meta.appendChild(kickBtn);
		}

		slotEl.append(head, ident, meta);
	} else {
		const eb = document.createElement("span");
		eb.className = "slot-role-badge";
		eb.textContent = `Slot ${slotIdx + 1} · Open`;
		badges.appendChild(eb);
		head.appendChild(badges);

		const emptyRow = document.createElement("div");
		emptyRow.className = "slot-empty-actions";
		const waitTxt = document.createElement("span");
		waitTxt.className = "slot-waiting-text";
		waitTxt.textContent = "Waiting for player";
		const actRow = document.createElement("div");
		actRow.className = "slot-action-row";

		if (state.mySeat === "spectate") {
			const playBtn = document.createElement("button");
			playBtn.type = "button";
			playBtn.className = "btn-primary btn-xs";
			playBtn.textContent = "Join Slot";
			playBtn.addEventListener("click", () => brOnline.setSeat("play"));
			actRow.appendChild(playBtn);
		}
		if (isHost && brOnline.user) {
			const invBtn = document.createElement("button");
			invBtn.type = "button";
			invBtn.className = "btn-secondary btn-xs";
			invBtn.textContent = "Invite";
			invBtn.addEventListener("click", openInviteModal);
			actRow.appendChild(invBtn);
		}

		emptyRow.append(waitTxt, actRow);
		slotEl.append(head, emptyRow);
	}
}

function updateRoomScreen(state) {
	if (!state) return;
	const isHost = Boolean(state.isHost);
	const players = Array.isArray(state.players) ? state.players : [null, null];
	const spectators = Array.isArray(state.spectators) ? state.spectators : [];
	const maxSpec = state.maxSpectators || 6;

	roomPinBadge.textContent = `PIN ${formatPin(state.pin)}`;

	renderPlayerSlot(roomSlotEls[0], 0, players[0], state);
	renderPlayerSlot(roomSlotEls[1], 1, players[1], state);

	spectatorsCountBadge.textContent = `${spectators.length} / ${maxSpec}`;
	const openPlayerSlot = !players[0] || !players[1];
	if (state.mySeat === "spectate") {
		switchSeatBtn.textContent = "Switch to Play";
		switchSeatBtn.disabled = !openPlayerSlot;
	} else {
		switchSeatBtn.textContent = "Move to Spectate";
		switchSeatBtn.disabled = spectators.length >= maxSpec;
	}

	roomSpectatorsList.textContent = "";
	if (spectators.length === 0) {
		const empty = document.createElement("div");
		empty.className = "empty-state compact-empty";
		empty.textContent = "No spectators";
		roomSpectatorsList.appendChild(empty);
	} else {
		for (const sp of spectators) {
			const row = document.createElement("div");
			row.className = "list-row";

			const main = document.createElement("div");
			main.className = "row-main";
			const title = document.createElement("div");
			title.className = "row-title";
			title.appendChild(createFlagNode(sp.countryCode));
			const n = document.createElement("span");
			n.className = "row-name";
			n.textContent = sp.id === state.myId ? `${sp.name} (You)` : sp.name;
			title.appendChild(n);
			if (sp.isHost) {
				const hb = document.createElement("span");
				hb.className = "tier-badge";
				hb.textContent = "Host";
				title.appendChild(hb);
			}

			const sub = document.createElement("div");
			sub.className = "row-sub";
			sub.appendChild(createSvgIcon(sp.device === "Mobile" ? "smartphone" : "desktop", 14));
			const subTxt = document.createElement("span");
			subTxt.textContent = sp.tier && sp.tier !== "Guest" ? sp.tier : "Guest";
			const ping = document.createElement("span");
			ping.className = "ping-chip";
			ping.dataset.pingId = sp.id;
			ping.textContent = `${sp.rttMs || 0} ms`;
			sub.append(subTxt, ping);

			main.append(title, sub);
			row.appendChild(main);

			if (isHost && sp.id !== state.myId) {
				const actions = document.createElement("div");
				actions.className = "row-actions";
				const kBtn = document.createElement("button");
				kBtn.type = "button";
				kBtn.className = "btn-danger-outline btn-xs";
				kBtn.textContent = "Kick";
				kBtn.addEventListener("click", () => brOnline.kickMember(sp.id));
				actions.appendChild(kBtn);
				row.appendChild(actions);
			}
			roomSpectatorsList.appendChild(row);
		}
	}

	renderRoomSettings(state.settings, isHost);
	renderJoinRequests();

	const hasTwoPlayers = Boolean(players[0] && players[1]);
	const unreadyGuest = players.find((p) => p && !p.isHost && !p.ready);

	if (isHost) {
		startMatchBtn.hidden = false;
		readyToggleBtn.hidden = true;
		startMatchBtn.disabled = !state.canStart || brOnline.startingMatch;
		startMatchBtn.textContent = brOnline.startingMatch ? "Starting..." : "Start Match";
		if (!hasTwoPlayers) {
			roomStatus.textContent = "Need 2 players in slots to start.";
		} else if (unreadyGuest) {
			roomStatus.textContent = `Waiting for ${unreadyGuest.name} to press Ready`;
		} else {
			roomStatus.textContent = "All players ready";
		}
	} else if (state.mySeat === "play") {
		startMatchBtn.hidden = true;
		readyToggleBtn.hidden = false;
		if (state.myReady) {
			readyToggleBtn.textContent = "Ready ✓";
			readyToggleBtn.classList.add("btn-ready-active");
			roomStatus.textContent = hasTwoPlayers ? "Waiting for host to start" : "Waiting for second player";
		} else {
			readyToggleBtn.textContent = "Ready";
			readyToggleBtn.classList.remove("btn-ready-active");
			roomStatus.textContent = "Press Ready when set";
		}
	} else {
		startMatchBtn.hidden = true;
		readyToggleBtn.hidden = true;
		roomStatus.textContent = hasTwoPlayers ? "Spectating · Waiting for host to start" : "Spectating · Waiting for players";
	}
}

// Name Tags & Floating Twemoji Emojis
function hideNameTags() {
	playerNameLayer.hidden = true;
	for (let i = 0; i < 4; i++) {
		if (!nameTagEls[i].hidden) nameTagEls[i].hidden = true;
		lastTagPos[i].x = NaN;
		lastTagPos[i].y = NaN;
	}
	emoteLeftEl.hidden = true;
	emoteRightEl.hidden = true;
	lastLeftEmote = "";
	lastRightEmote = "";
}

function positionBubble(el, x, y, offsetY = 0) {
	el.style.transform = `translate3d(${x.toFixed(1)}px, ${(y + offsetY).toFixed(1)}px, 0) translate(-50%, -100%)`;
}

let cachedVw = window.innerWidth;
let cachedVh = window.innerHeight;
function syncViewportBounds() {
	cachedVw = window.innerWidth;
	cachedVh = window.innerHeight;
}
window.addEventListener("resize", syncViewportBounds);
window.addEventListener("orientationchange", syncViewportBounds);
document.addEventListener("fullscreenchange", syncViewportBounds);
document.addEventListener("webkitfullscreenchange", syncViewportBounds);

const placedBuf = [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }];

function updateNameTags({ coords, leftName, rightName, mySide, emotes }) {
	if (!coords) {
		hideNameTags();
		return;
	}
	let anyVisible = false;
	let placedCount = 0;
	const vw = cachedVw;
	const vh = cachedVh;

	for (let i = 0; i < 4; i++) {
		const c = coords[i];
		const el = nameTagEls[i];
		if (!c || c.valid === false || !el) {
			if (el && !el.hidden) el.hidden = true;
			continue;
		}
		anyVisible = true;
		const isRightSide = i < 2;
		const desiredName = isRightSide ? rightName : leftName;
		if (lastTagTexts[i] !== desiredName) {
			lastTagTexts[i] = desiredName;
			el.textContent = desiredName;
		}

		const isMyTeam =
			mySide === "spectator" ||
			(isRightSide && mySide === "right") ||
			(!isRightSide && mySide === "left");
		const teamSide = isRightSide ? "right" : "left";
		const targetClass = isMyTeam
			? (teamSide === "left" ? "char-name-tag team-left" : "char-name-tag team-right")
			: "char-name-tag team-grey";
		if (lastTagClasses[i] !== targetClass) {
			lastTagClasses[i] = targetClass;
			el.className = targetClass;
		}

		let x = Math.max(40, Math.min(vw - 40, c.x));
		let y = Math.max(54, Math.min(vh - 10, c.y));
		for (let j = 0; j < placedCount; j++) {
			const prev = placedBuf[j];
			if (Math.abs(x - prev.x) < 56 && Math.abs(y - prev.y) < 20) {
				y = Math.max(54, prev.y - 20);
			}
		}
		const slot = placedBuf[placedCount++];
		slot.x = x;
		slot.y = y;

		if (el.hidden) el.hidden = false;
		const prevPos = lastTagPos[i];
		if (!(Math.abs(x - prevPos.x) < 0.25 && Math.abs(y - prevPos.y) < 0.25)) {
			prevPos.x = x;
			prevPos.y = y;
			positionBubble(el, x, y);
		}
	}

	const leftAnchor = !nameTagEls[2].hidden ? lastTagPos[2] : lastTagPos[3];
	const rightAnchor = !nameTagEls[0].hidden ? lastTagPos[0] : lastTagPos[1];

	if (emotes?.left && Number.isFinite(leftAnchor?.x)) {
		if (lastLeftEmote !== emotes.left.emoji) {
			lastLeftEmote = emotes.left.emoji;
			emoteLeftEl.textContent = "";
			emoteLeftEl.appendChild(createEmoteNode(lastLeftEmote));
		}
		emoteLeftEl.hidden = false;
		positionBubble(emoteLeftEl, leftAnchor.x, leftAnchor.y, -24);
	} else {
		emoteLeftEl.hidden = true;
	}

	if (emotes?.right && Number.isFinite(rightAnchor?.x)) {
		if (lastRightEmote !== emotes.right.emoji) {
			lastRightEmote = emotes.right.emoji;
			emoteRightEl.textContent = "";
			emoteRightEl.appendChild(createEmoteNode(lastRightEmote));
		}
		emoteRightEl.hidden = false;
		positionBubble(emoteRightEl, rightAnchor.x, rightAnchor.y, -24);
	} else {
		emoteRightEl.hidden = true;
	}

	if (playerNameLayer.hidden !== !anyVisible) {
		playerNameLayer.hidden = !anyVisible;
	}
}

// Tabs (Auth Gate)
function setupTabGroup(tabs, panels, onSelect) {
	const activate = (idx, focusTab = false) => {
		tabs.forEach((tab, i) => {
			const active = i === idx;
			tab.setAttribute("aria-selected", active ? "true" : "false");
			if (panels[i]) panels[i].hidden = !active;
		});
		if (focusTab) tabs[idx]?.focus();
		onSelect?.(idx);
	};

	tabs.forEach((tab, idx) => {
		tab.addEventListener("click", () => activate(idx, false));
		tab.addEventListener("keydown", (e) => {
			if (e.key === "ArrowRight") {
				e.preventDefault();
				activate((idx + 1) % tabs.length, true);
			} else if (e.key === "ArrowLeft") {
				e.preventDefault();
				activate((idx - 1 + tabs.length) % tabs.length, true);
			}
		});
	});
	return activate;
}

setupTabGroup(authTabs, [signinForm, signupForm], () => {
	signinError.textContent = "";
	signupError.textContent = "";
});

// Dark Mode Toggle & Three-State Theme Controls (dark-mode-toggle)
function getStoredColorScheme() {
	try {
		const v = localStorage.getItem("color-scheme");
		return v === "light" || v === "dark" ? v : null;
	} catch (_) {
		return null;
	}
}

function applyColorScheme(stored) {
	if (colorSchemeMeta) {
		colorSchemeMeta.content = stored === "light" || stored === "dark" ? stored : "light dark";
	}
	const activeChoice = stored || "system";
	const sysLabel = darkMql.matches ? "Dark" : "Light";
	for (const btn of themeChoiceBtns) {
		const choice = btn.dataset.themeChoice;
		const active = choice === activeChoice;
		btn.classList.toggle("is-active", active);
		btn.setAttribute("aria-pressed", active ? "true" : "false");
		if (choice === "system") {
			btn.textContent = `System (${sysLabel})`;
		}
	}
}

function toggleColorScheme() {
	const systemDark = darkMql.matches;
	const stored = getStoredColorScheme();
	const renderedDark = stored === "dark" || (!stored && systemDark);
	const target = renderedDark ? "light" : "dark";
	if ((target === "dark") !== systemDark) {
		try { localStorage.setItem("color-scheme", target); } catch (_) {}
		applyColorScheme(target);
	} else {
		try { localStorage.removeItem("color-scheme"); } catch (_) {}
		applyColorScheme(null);
	}
}

applyColorScheme(getStoredColorScheme());
for (const btn of [gateThemeBtn, lobbyThemeBtn]) {
	btn?.addEventListener("click", toggleColorScheme);
}
for (const btn of themeChoiceBtns) {
	btn.addEventListener("click", () => {
		const choice = btn.dataset.themeChoice;
		if (choice === "system") {
			try { localStorage.removeItem("color-scheme"); } catch (_) {}
			applyColorScheme(null);
		} else if (choice === "light" || choice === "dark") {
			try { localStorage.setItem("color-scheme", choice); } catch (_) {}
			applyColorScheme(choice);
		}
	});
}
window.addEventListener("storage", (e) => {
	if (e.key === "color-scheme") applyColorScheme(getStoredColorScheme());
});
darkMql.addEventListener("change", () => applyColorScheme(getStoredColorScheme()));

// Bottom Navigation Wiring
for (const [key, btn] of Object.entries(navButtons)) {
	btn.addEventListener("click", () => switchNavPage(key));
}

// Volume Popovers & Sliders
lobbyVolBtn.addEventListener("click", (e) => {
	e.stopPropagation();
	const next = !lobbyVolPopover.hidden;
	lobbyVolPopover.hidden = next;
	lobbyVolBtn.setAttribute("aria-expanded", String(!next));
});

hudVolPopover.addEventListener("pointerdown", (e) => {
	e.stopPropagation();
});

hudVolBtn.addEventListener("click", (e) => {
	e.stopPropagation();
	const next = !hudVolPopover.hidden;
	hudVolPopover.hidden = next;
	hudVolBtn.setAttribute("aria-expanded", String(!next));
	hudVolBtn.blur();
});

document.addEventListener("pointerdown", (e) => {
	if (!lobbyVolPopover.hidden && !e.target.closest(".popover-wrap")) {
		lobbyVolPopover.hidden = true;
		lobbyVolBtn.setAttribute("aria-expanded", "false");
	}
	if (!hudVolPopover.hidden && !e.target.closest(".popover-wrap")) {
		hudVolPopover.hidden = true;
		hudVolBtn.setAttribute("aria-expanded", "false");
	}
});

for (const slider of [lobbyVolumeSlider, hudVolumeSlider]) {
	syncSliderCSS(slider);
	slider.addEventListener("input", () => {
		syncSliderCSS(slider);
		brOnline.setMasterVolume(Number(slider.value) / 100);
	});
}

hudVolumeSlider.addEventListener("change", () => hudVolumeSlider.blur());
hudVolumeSlider.addEventListener("pointerup", () => hudVolumeSlider.blur());

for (const muteBtn of [lobbyMuteBtn, hudMuteBtn]) {
	muteBtn.addEventListener("click", () => {
		if (brOnline.masterVolume > 0.001) {
			lastNonZeroVolume = brOnline.masterVolume;
			brOnline.setMasterVolume(0);
		} else {
			brOnline.setMasterVolume(lastNonZeroVolume > 0.05 ? lastNonZeroVolume : 0.8);
		}
		muteBtn.blur();
	});
}

hudFsBtn.addEventListener("click", () => {
	brOnline.toggleFullscreen();
	hudFsBtn.blur();
});

for (const hudBtn of [hudVolBtn, hudMuteBtn, hudFsBtn, leaveMatchBtn]) {
	hudBtn.addEventListener("mousedown", (e) => e.preventDefault());
}

// Show Password toggles
for (const btn of document.querySelectorAll(".toggle-pw")) {
	btn.addEventListener("click", () => {
		const target = document.getElementById(btn.dataset.target);
		if (!target) return;
		const showing = target.type === "text";
		target.type = showing ? "password" : "text";
		setIconContent(btn, showing ? "visibility" : "visibility_off", 18);
		btn.setAttribute("aria-label", showing ? "Show password" : "Hide password");
	});
}

// Auth Gate Submissions
signinForm.addEventListener("submit", async (e) => {
	e.preventDefault();
	signinError.textContent = "";
	const res = await brOnline.loginAccount({
		username: signinUsername.value.trim(),
		password: signinPassword.value
	});
	if (!res.ok) {
		signinError.textContent = res.error || "Sign in failed.";
		return;
	}
	signinPassword.value = "";
	enterLobbyShell();
});

signupForm.addEventListener("submit", async (e) => {
	e.preventDefault();
	signupError.textContent = "";
	const res = await brOnline.registerAccount({
		username: signupUsername.value.trim(),
		nickname: signupNickname.value.trim(),
		password: signupPassword.value
	});
	if (!res.ok) {
		signupError.textContent = res.error || "Account creation failed.";
		return;
	}
	signupPassword.value = "";
	enterLobbyShell();
});

guestEntryForm.addEventListener("submit", (e) => {
	e.preventDefault();
	brOnline.enterAsGuest(guestNameInput.value);
	enterLobbyShell();
});

guestRenameForm.addEventListener("submit", (e) => {
	e.preventDefault();
	playerNameInput.value = brOnline.setGuestName(playerNameInput.value);
	showToast("Nickname saved");
});

guestSigninCta.addEventListener("click", () => showAuthGate(false));

// Account / Profile Modal
function openProfileModal() {
	const u = brOnline.user;
	if (!u) {
		showAuthGate(false);
		return;
	}
	profileNicknameEl.textContent = u.nickname;
	profileUsernameEl.textContent = `@${u.username}`;
	profileTierEl.textContent = u.tier;
	profileWinsEl.textContent = String(u.wins);
	profileLossesEl.textContent = String(u.losses);
	profileWinrateEl.textContent = `${u.winRate}%`;
	profileNicknameInput.value = u.nickname;
	if (!profileDialog.open) profileDialog.showModal();
}

accountBtn.addEventListener("click", () => {
	if (brOnline.user) openProfileModal();
	else showAuthGate(false);
});
profileCloseBtn.addEventListener("click", () => profileDialog.close());
inviteCloseBtn.addEventListener("click", () => inviteDialog.close());

profileNicknameForm.addEventListener("submit", async (e) => {
	e.preventDefault();
	const res = await brOnline.updateNickname(profileNicknameInput.value.trim());
	if (!res.ok) {
		showErrorPopup(res.error || "Could not update nickname.");
		return;
	}
	openProfileModal();
	updateAccountAccessUI();
});

logoutBtn.addEventListener("click", async () => {
	await brOnline.logoutAccount();
	profileDialog.close();
	showAuthGate(false);
});

addFriendForm.addEventListener("submit", async (e) => {
	e.preventDefault();
	const username = addFriendInput.value.trim();
	if (!username) return;
	const res = await brOnline.addFriend(username);
	if (!res.ok) {
		showErrorPopup(res.error || "Could not send friend request.");
		return;
	}
	addFriendInput.value = "";
	showToast(res.accepted ? "Friend added" : "Friend request sent");
	brOnline.fetchFriends().then(() => renderFriends(brOnline.friendsData));
});

// Lobby Play Actions
createRoomBtn.addEventListener("click", () => {
	pendingRequests = [];
	brOnline.createLobby(brOnline.localName);
});

joinPinForm.addEventListener("submit", (e) => {
	e.preventDefault();
	const pin = pinInput.value.replace(/\D+/g, "").slice(0, 6);
	pinInput.value = pin;
	if (!/^\d{6}$/.test(pin)) {
		showErrorPopup("Enter a 6-digit PIN.");
		return;
	}
	brOnline.joinByPin(pin, brOnline.localName);
});

pinInput.addEventListener("input", () => {
	const cleaned = pinInput.value.replace(/\D+/g, "").slice(0, 6);
	if (pinInput.value !== cleaned) pinInput.value = cleaned;
});

// Invite Friend Modal
async function openInviteModal() {
	if (!brOnline.user) return;
	await brOnline.fetchFriends();
	const onlineFriends = (brOnline.friendsData.friends || []).filter((f) => f.online);
	inviteFriendsList.textContent = "";
	if (onlineFriends.length === 0) {
		const empty = document.createElement("div");
		empty.className = "empty-state";
		empty.textContent = "No online friends";
		inviteFriendsList.appendChild(empty);
	} else {
		for (const f of onlineFriends) {
			const row = document.createElement("div");
			row.className = "list-row";
			const main = document.createElement("div");
			main.className = "row-main";
			const title = document.createElement("div");
			title.className = "row-title";
			if (f.countryCode) title.appendChild(createFlagNode(f.countryCode));
			const n = document.createElement("span");
			n.textContent = f.nickname;
			title.appendChild(n);
			main.appendChild(title);
			const btn = document.createElement("button");
			btn.type = "button";
			btn.className = "btn-primary btn-xs";
			btn.textContent = "Invite";
			btn.addEventListener("click", () => {
				brOnline.inviteFriend(f.id);
				inviteDialog.close();
			});
			row.append(main, btn);
			inviteFriendsList.appendChild(row);
		}
	}
	if (!inviteDialog.open) inviteDialog.showModal();
}

toastAcceptBtn.addEventListener("click", () => {
	if (pendingInvitePin) {
		const pin = pendingInvitePin;
		toastBanner.hidden = true;
		pendingInvitePin = "";
		brOnline.joinByPin(pin, brOnline.localName);
	}
});

toastDeclineBtn.addEventListener("click", () => {
	toastBanner.hidden = true;
	pendingInvitePin = "";
});

// Room Actions
copyPinBtn.addEventListener("click", () => copyText(brOnline.pin, copyPinBtn, "Copy PIN"));
copyLinkBtn.addEventListener("click", () => {
	const url = new URL(window.location.href);
	url.searchParams.set("pin", brOnline.pin);
	copyText(url.toString(), copyLinkBtn, "Copy Link");
});

winscoreDec.addEventListener("click", () => {
	const next = Math.max(1, (brOnline.roomSettings.winScore || 5) - 1);
	brOnline.updateSettings({ ...brOnline.roomSettings, winScore: next });
});

winscoreInc.addEventListener("click", () => {
	const next = Math.min(20, (brOnline.roomSettings.winScore || 5) + 1);
	brOnline.updateSettings({ ...brOnline.roomSettings, winScore: next });
});

for (const btn of scorePresetBtns) {
	btn.addEventListener("click", () => {
		const val = Number(btn.dataset.score);
		brOnline.updateSettings({ ...brOnline.roomSettings, winScore: val });
	});
}

switchSeatBtn.addEventListener("click", () => {
	brOnline.setSeat(brOnline.mySeat === "spectate" ? "play" : "spectate");
});
startMatchBtn.addEventListener("click", () => brOnline.hostStartMatch());
readyToggleBtn.addEventListener("click", () => brOnline.toggleRoomReady());

roomLeaveBtn.addEventListener("click", () => {
	pendingRequests = [];
	brOnline.leaveLobbyOrMatch();
	enterLobbyShell();
});

leaveMatchBtn.addEventListener("click", () => {
	brOnline.leaveLobbyOrMatch();
	enterLobbyShell();
});

pauseLeaveBtn.addEventListener("click", () => {
	brOnline.leaveLobbyOrMatch();
	enterLobbyShell();
});

rematchBtn.addEventListener("click", () => {
	rematchBtn.disabled = true;
	brOnline.requestRematch();
});

backRoomBtn.addEventListener("click", () => brOnline.returnToRoom());
backLobbyBtn.addEventListener("click", () => {
	brOnline.leaveLobbyOrMatch();
	enterLobbyShell();
});

for (const btn of document.querySelectorAll(".emote-btn")) {
	btn.addEventListener("mousedown", (e) => e.preventDefault());
	btn.addEventListener("click", () => {
		brOnline.sendEmote(btn.dataset.emoji);
		btn.blur();
	});
}

for (const dlg of [pauseDialog, gameoverDialog]) {
	dlg.addEventListener("cancel", (e) => e.preventDefault());
	dlg.addEventListener("close", () => { dlg.returnValue = ""; });
}

window.addEventListener("beforeinstallprompt", (e) => {
	e.preventDefault();
	deferredInstallPrompt = e;
	if (installPwaBtn) installPwaBtn.hidden = false;
});

if (installPwaBtn) {
	installPwaBtn.addEventListener("click", async () => {
		if (!deferredInstallPrompt) return;
		deferredInstallPrompt.prompt();
		await deferredInstallPrompt.userChoice.catch(() => {});
		deferredInstallPrompt = null;
		installPwaBtn.hidden = true;
	});
}

// UI Bridge
const uiBridge = {
	setVolumeUI,
	updateServerConnection(connected, rttMs) {
		serverStatusPill.classList.toggle("is-online", connected);
		serverPingText.textContent = connected ? `${rttMs || 0} ms` : "Offline";
	},
	onWelcome({ user, rooms, friends }) {
		if (user || brOnline.isGuestMode) {
			if (brOnline.phase !== "room" && brOnline.phase !== "playing" && brOnline.phase !== "gameover") {
				enterLobbyShell();
			} else {
				updateAccountAccessUI();
			}
			renderRoomsList(rooms, brOnline.pendingJoinPin);
			if (user && friends) renderFriends(friends);
			refreshRankings();
			if (user) refreshHistory();
		} else {
			showAuthGate(false);
		}
	},
	onProfileUpdate() {
		updateAccountAccessUI();
		refreshRankings();
		refreshHistory();
	},
	onFriendsUpdate(friends) {
		renderFriends(friends);
	},
	renderRoomsList,
	showToast,
	showError: showErrorPopup,
	setStartingMatch(starting) {
		if (brOnline.isHost) {
			startMatchBtn.disabled = Boolean(starting) || !brOnline.canStartMatch;
			startMatchBtn.textContent = starting ? "Starting..." : "Start Match";
		}
	},
	addJoinRequest(req) {
		pendingRequests = pendingRequests.filter((r) => r.requestId !== req.requestId);
		pendingRequests.push(req);
		renderJoinRequests();
	},
	removeJoinRequest(requestId) {
		pendingRequests = pendingRequests.filter((r) => r.requestId !== requestId);
		renderJoinRequests();
	},
	showMatchInvite(msg) {
		const who = msg.fromName || "Friend";
		showToast(`${who} invited you! (PIN ${formatPin(msg.pin)})`, "info", msg.pin);
	},
	enterLobby() {
		pendingRequests = [];
		if (brOnline.user || brOnline.isGuestMode) enterLobbyShell();
		else showAuthGate(false);
	},
	enterRoom(state) {
		showRoomScreen(state);
	},
	updateRoom(state) {
		if (!viewRoom.hidden) {
			updateRoomScreen(state);
		}
	},
	updateRoomPings(pings) {
		if (viewRoom.hidden || !pings || typeof pings !== "object") return;
		for (const el of viewRoom.querySelectorAll("[data-ping-id]")) {
			const id = el.dataset.pingId;
			if (id && pings[id] !== undefined) {
				el.textContent = `${pings[id] | 0} ms`;
			}
		}
	},
	enterMatch({ side, isSpectator, localName, myRttMs, oppRttMs, leftRttMs, rightRttMs, fps }) {
		authGate.hidden = true;
		appShell.hidden = true;
		closeMatchModals();
		rematchBtn.disabled = false;
		rematchBtn.hidden = Boolean(isSpectator);
		rematchBtn.textContent = "Rematch (Swap Sides)";
		gameoverStatus.textContent = "";

		if (isSpectator || side === "spectator") {
			hudRole.textContent = "Spectating";
			hudRole.className = "hud-pill";
			hudNet.textContent = `Left ${leftRttMs || 0} ms · Right ${rightRttMs || 0} ms · ${fps || 60} FPS`;
			emoteBar.hidden = true;
		} else {
			const sideLabel = side === "left" ? "Left (Red)" : "Right (Blue)";
			hudRole.textContent = localName ? `${localName} · ${sideLabel}` : sideLabel;
			hudRole.className = side === "left" ? "hud-pill team-left" : "hud-pill team-right";
			hudNet.textContent = `You ${myRttMs || 0} ms · Opp ${oppRttMs || 0} ms · ${fps || 60} FPS`;
			emoteBar.hidden = false;
		}

		onlineHud.hidden = false;
	},
	updateHud(myRttMs, oppRttMs, fps, isSpectator = false, leftRttMs = 0, rightRttMs = 0) {
		if (isSpectator) {
			hudNet.textContent = `Left ${leftRttMs || 0} ms · Right ${rightRttMs || 0} ms · ${fps || 60} FPS`;
		} else {
			hudNet.textContent = `You ${myRttMs || 0} ms · Opp ${oppRttMs || 0} ms · ${fps || 60} FPS`;
		}
	},
	updateNameTags,
	hideNameTags,
	setTabPause(paused, localAway, remoteAway) {
		if (!paused) {
			if (pauseDialog.open) pauseDialog.close();
			return;
		}
		if (brOnline.isSpectator) {
			pauseMessage.textContent = "A player left the tab. Paused until they return...";
		} else if (remoteAway && !localAway) {
			pauseMessage.textContent = "Opponent left the tab. Paused until they return...";
		} else if (localAway && remoteAway) {
			pauseMessage.textContent = "Both players away. Paused...";
		} else {
			pauseMessage.textContent = "Paused while tab is inactive.";
		}
		if (!pauseDialog.open) pauseDialog.showModal();
	},
	showGameOver({ winnerSide, winnerName, mySide, isSpectator, isHost, p1Score, p2Score, leftName, rightName }) {
		onlineHud.hidden = true;
		emoteBar.hidden = true;
		hideNameTags();
		if (pauseDialog.open) pauseDialog.close();
		gameoverScore.textContent = `${leftName} ${p2Score} — ${p1Score} ${rightName}`;

		if (isSpectator || mySide === "spectator") {
			const wName = winnerName || (winnerSide === "left" ? leftName : rightName);
			gameoverTitle.textContent = `${wName} Wins`;
			rematchBtn.hidden = true;
			backRoomBtn.hidden = !isHost;
			gameoverStatus.textContent = "Waiting for players...";
			if (!gameoverDialog.open) gameoverDialog.showModal();
			(isHost ? backRoomBtn : backLobbyBtn).focus();
		} else {
			const youWon = winnerSide === mySide;
			gameoverTitle.textContent = youWon ? "You Win" : "You Lose";
			rematchBtn.hidden = false;
			rematchBtn.disabled = false;
			rematchBtn.textContent = "Rematch (Swap Sides)";
			backRoomBtn.hidden = false;
			gameoverStatus.textContent = "Both players click Rematch to play again (0/2)";
			if (!gameoverDialog.open) gameoverDialog.showModal();
			rematchBtn.focus();
		}
	},
	updateRematchState(localReady, remoteReady, remoteName = "Opponent", isSpectator = false, readyCount = 0) {
		if (isSpectator) {
			gameoverStatus.textContent = readyCount >= 2 ? "2/2 ready · Swapping sides..." : `Players rematch ready (${readyCount}/2)`;
			return;
		}
		if (localReady) {
			rematchBtn.disabled = true;
			rematchBtn.textContent = "Rematch Ready ✓";
		} else {
			rematchBtn.disabled = false;
			rematchBtn.textContent = "Rematch (Swap Sides)";
		}
		if (localReady && remoteReady) {
			gameoverStatus.textContent = "2/2 ready · Swapping sides...";
		} else if (localReady) {
			gameoverStatus.textContent = `1/2 ready · Waiting for ${remoteName}...`;
		} else if (remoteReady) {
			gameoverStatus.textContent = `${remoteName} wants a rematch (1/2)`;
		} else {
			gameoverStatus.textContent = "Both players click Rematch to play again (0/2)";
		}
	},
	onDisconnected(reason) {
		pendingRequests = [];
		hideNameTags();
		if (brOnline.user || brOnline.isGuestMode) enterLobbyShell();
		else showAuthGate(false);
		showToast(reason || "Connection lost.", "error");
	}
};

brOnline.registerUI(uiBridge);
showAuthGate(Boolean(brOnline.authToken));
brOnline.startNetwork();

// Fallback in case server connection takes >3s while restoring session: reveal forms
setTimeout(() => {
	if (!authGate.hidden && !gateLoading.hidden) {
		showAuthGate(false);
	}
}, 3000);

const params = new URLSearchParams(window.location.search);
const urlPin = (params.get("pin") || "").replace(/\D+/g, "").slice(0, 6);
if (urlPin.length === 6) {
	pinInput.value = urlPin;
}
