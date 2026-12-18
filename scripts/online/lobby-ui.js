import { brOnline, sanitizePlayerName } from "./game-sync.js";

// Google Material Symbols Rounded SVG paths (24x24 viewBox)
const MATERIAL_ICONS = {
	basketball: "M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm7.93 9h-2.95a15.8 15.8 0 0 0-1.39-5.93A8.03 8.03 0 0 1 19.93 11zM12 4.07c.95 1.38 1.69 3.92 1.93 6.93h-3.86c.24-3.01.98-5.55 1.93-6.93zM8.41 5.07A15.8 15.8 0 0 0 7.02 11H4.07a8.03 8.03 0 0 1 4.34-5.93zM4.07 13h2.95c.19 2.2.72 4.24 1.39 5.93A8.03 8.03 0 0 1 4.07 13zM12 19.93c-.95-1.38-1.69-3.92-1.93-6.93h3.86c-.24 3.01-.98 5.55-1.93 6.93zm3.59-1a15.8 15.8 0 0 0 1.39-5.93h2.95a8.03 8.03 0 0 1-4.34 5.93z",
	rooms: "M14 6v15H3v-2h2V3h9v1h5v15h2v2h-7v-2h3V6h-3zm-4 5v2h2v-2h-2z",
	friends: "M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5s-3 1.34-3 3 1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z",
	rankings: "M19 5h-2V3H7v2H5c-1.1 0-2 .9-2 2v1c0 2.55 1.92 4.63 4.39 4.94.63 1.5 1.98 2.63 3.61 2.96V19H7v2h10v-2h-4v-3.1c1.63-.33 2.98-1.46 3.61-2.96C19.08 12.63 21 10.55 21 8V7c0-1.1-.9-2-2-2zM5 8V7h2v3.82C5.84 10.4 5 9.3 5 8zm14 0c0 1.3-.84 2.4-2 2.82V7h2v1z",
	person: "M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z",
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
	light_mode: "M12 7c-2.76 0-5 2.24-5 5s2.24 5 5 5 5-2.24 5-5-2.24-5-5-5zM2 13h2c.55 0 1-.45 1-1s-.45-1-1-1H2c-.55 0-1 .45-1 1s.45 1 1 1zm18 0h2c.55 0 1-.45 1-1s-.45-1-1-1h-2c-.55 0-1 .45-1 1s.45 1 1 1zM11 2v2c0 .55.45 1 1 1s1-.45 1-1V2c0-.55-.45-1-1-1s-1 .45-1 1zm0 18v2c0 .55.45 1 1 1s1-.45 1-1v-2c0-.55-.45-1-1-1s-1 .45-1 1zM5.99 4.58a.996.996 0 0 0-1.41 0 .996.996 0 0 0 0 1.41l1.06 1.06c.39.39 1.03.39 1.41 0s.39-1.03 0-1.41L5.99 4.58zm12.37 12.37a.996.996 0 0 0-1.41 0 .996.996 0 0 0 0 1.41l1.06 1.06c.39.39 1.03.39 1.41 0a.996.996 0 0 0 0-1.41l-1.06-1.06zm1.06-10.96a.996.996 0 0 0 0-1.41.996.996 0 0 0-1.41 0l-1.06 1.06c-.39.39-.39 1.03 0 1.41s1.03.39 1.41 0l1.06-1.06zM7.05 18.36a.996.996 0 0 0 0-1.41.996.996 0 0 0-1.41 0l-1.06 1.06c-.39.39-.39 1.03 0 1.41s1.03.39 1.41 0l1.06-1.06z",
	add: "M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"
};

const TWEMOJI_HEX = {
	"😂": "1f602",
	"🔥": "1f525",
	"👏": "1f44f",
	"😱": "1f631",
	"😭": "1f62d",
	"😎": "1f60e"
};

const DEFAULT_ELO_TIERS = [
	{ minElo: 0, name: "Rookie" },
	{ minElo: 1000, name: "Iron" },
	{ minElo: 1100, name: "Bronze" },
	{ minElo: 1200, name: "Silver" },
	{ minElo: 1300, name: "Gold" },
	{ minElo: 1400, name: "Platinum" },
	{ minElo: 1500, name: "Diamond" },
	{ minElo: 1600, name: "Ascendant" },
	{ minElo: 1700, name: "Immortal" },
	{ minElo: 1800, name: "Master" }
];

function setTierAttr(el, tierName) {
	if (!el) return;
	const slug = String(tierName || "").trim().toLowerCase();
	if (slug && slug !== "guest") el.dataset.tier = slug;
	else delete el.dataset.tier;
}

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

const STAT_ROWS_CONFIG = [
	{ key: "longGoals", label: "Long Goal" },
	{ key: "shortGoals", label: "Short Goal" },
	{ key: "assists", label: "Assist" },
	{ key: "steals", label: "Steal" },
	{ key: "blocks", label: "Block" },
	{ key: "rebounds", label: "Rebound" },
	{ key: "turnovers", label: "Turnover" }
];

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
	profile: document.getElementById("nav-profile")
};
const pages = {
	play: document.getElementById("page-play"),
	friends: document.getElementById("page-friends"),
	rankings: document.getElementById("page-rankings"),
	profile: document.getElementById("page-profile")
};

const gateThemeBtn = document.getElementById("gate-theme-btn");
const lobbyThemeBtn = document.getElementById("lobby-theme-btn");
const themeChoiceBtns = Array.from(document.querySelectorAll(".theme-choice-btn"));
const colorSchemeMeta = document.querySelector('meta[name="color-scheme"]');
const darkMql = window.matchMedia("(prefers-color-scheme: dark)");
const serverStatusPill = document.getElementById("server-status-pill");
const serverPingText = document.getElementById("server-ping-text");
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
const myRankElo = document.getElementById("my-rank-elo");
const rankProgressLabel = document.getElementById("rank-progress-label");
const rankProgressPct = document.getElementById("rank-progress-pct");
const rankTierProgress = document.getElementById("rank-tier-progress");
const rankTiersGrid = document.getElementById("rank-tiers-grid");
const rankingsListEl = document.getElementById("rankings-list");

// My Profile Page Refs
const myProfileNickname = document.getElementById("my-profile-nickname");
const myProfileUsername = document.getElementById("my-profile-username");
const myProfileTier = document.getElementById("my-profile-tier");
const myProfileElo = document.getElementById("my-profile-elo");
const myProfileWins = document.getElementById("my-profile-wins");
const myProfileLosses = document.getElementById("my-profile-losses");
const myProfileWinrate = document.getElementById("my-profile-winrate");
const myStatLg = document.getElementById("my-stat-lg");
const myStatSg = document.getElementById("my-stat-sg");
const myStatAst = document.getElementById("my-stat-ast");
const myStatStl = document.getElementById("my-stat-stl");
const myStatBlk = document.getElementById("my-stat-blk");
const myStatReb = document.getElementById("my-stat-reb");
const myStatTo = document.getElementById("my-stat-to");
const myStatOg = document.getElementById("my-stat-og");
const profileNicknameForm = document.getElementById("profile-nickname-form");
const profileNicknameInput = document.getElementById("profile-nickname-input");
const logoutBtn = document.getElementById("logout-btn");
const historyListEl = document.getElementById("history-list");

// Room
const viewRoom = document.getElementById("view-room");
const roomTitle = document.getElementById("room-title");
const roomLeaveBtn = document.getElementById("room-leave-btn");
const roomPinBadge = document.getElementById("room-pin-badge");
const roomPublicBtn = document.getElementById("room-public-btn");
const roomPrivateBtn = document.getElementById("room-private-btn");
const copyPinBtn = document.getElementById("copy-pin-btn");
const copyLinkBtn = document.getElementById("copy-link-btn");
const roomInviteBtn = document.getElementById("room-invite-btn");
const roomFormatBadge = document.getElementById("room-format-badge");
const modeNogradeBtn = document.getElementById("mode-nograde-btn");
const modeRankedBtn = document.getElementById("mode-ranked-btn");
const roomSeatEls = {
	redFront: document.getElementById("seat-redFront"),
	redBack: document.getElementById("seat-redBack"),
	blueFront: document.getElementById("seat-blueFront"),
	blueBack: document.getElementById("seat-blueBack")
};
const spectatorsCountBadge = document.getElementById("spectators-count-badge");
const roomSpectatorsList = document.getElementById("room-spectators-list");

const settingsLockNote = document.getElementById("settings-lock-note");
const winscoreDec = document.getElementById("winscore-dec");
const winscoreInc = document.getElementById("winscore-inc");
const winscoreValue = document.getElementById("winscore-value");
const halftimeSwapBtn = document.getElementById("halftime-swap-btn");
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
const hudPing = document.getElementById("hud-ping");
const hudLoss = document.getElementById("hud-loss");
const hudFps = document.getElementById("hud-fps");
const hudVolBtn = document.getElementById("hud-vol-btn");
const hudVolPopover = document.getElementById("hud-vol-popover");
const hudMuteBtn = document.getElementById("hud-mute-btn");
const hudVolumeSlider = document.getElementById("hud-volume-slider");
const hudFsBtn = document.getElementById("hud-fs-btn");
const leaveMatchBtn = document.getElementById("leave-match-btn");
const emoteBar = document.getElementById("emote-bar");

const playerNameLayer = document.getElementById("player-name-layer");
const halftimeBanner = document.getElementById("halftime-banner");
const halftimeBadge = document.getElementById("halftime-badge");
const halftimeTitle = document.getElementById("halftime-title");
const spectatorReactionLayer = document.getElementById("spectator-reaction-layer");
let halftimeBannerTimer = null;
let halftimeLeaveTimer = null;
const nameTagEls = [
	document.getElementById("tag-p1"),
	document.getElementById("tag-p2"),
	document.getElementById("tag-p3"),
	document.getElementById("tag-p4")
];
const headEmoteEls = [
	document.getElementById("emote-p0"),
	document.getElementById("emote-p1"),
	document.getElementById("emote-p2"),
	document.getElementById("emote-p3")
];
const lastTagTexts = ["", "", "", ""];
const lastTagClasses = ["", "", "", ""];
const lastTagPos = [
	{ x: NaN, y: NaN },
	{ x: NaN, y: NaN },
	{ x: NaN, y: NaN },
	{ x: NaN, y: NaN }
];
const lastHeadEmotes = ["", "", "", ""];

// View Player Profile Modal
const profileDialog = document.getElementById("profile-dialog");
const profileCloseBtn = document.getElementById("profile-close-btn");
const profileNicknameEl = document.getElementById("profile-nickname");
const profileUsernameEl = document.getElementById("profile-username");
const profileTierEl = document.getElementById("profile-tier");
const profileEloEl = document.getElementById("profile-elo");
const profileRankEl = document.getElementById("profile-rank");
const profileRecordEl = document.getElementById("profile-record");
const profileWinrateEl = document.getElementById("profile-winrate");
const vpStatLg = document.getElementById("vp-stat-lg");
const vpStatSg = document.getElementById("vp-stat-sg");
const vpStatAst = document.getElementById("vp-stat-ast");
const vpStatStl = document.getElementById("vp-stat-stl");
const vpStatBlk = document.getElementById("vp-stat-blk");
const vpStatReb = document.getElementById("vp-stat-reb");
const vpStatTo = document.getElementById("vp-stat-to");
const vpStatOg = document.getElementById("vp-stat-og");
const vpAddFriendBtn = document.getElementById("vp-add-friend-btn");
const vpHistoryList = document.getElementById("vp-history-list");

// Room Member Action Modal
const memberActionDialog = document.getElementById("member-action-dialog");
const memberActionCloseBtn = document.getElementById("member-action-close-btn");
const maName = document.getElementById("ma-name");
const maSub = document.getElementById("ma-sub");
const maTier = document.getElementById("ma-tier");
const maProfileBtn = document.getElementById("ma-profile-btn");
const maFriendBtn = document.getElementById("ma-friend-btn");
const maKickBtn = document.getElementById("ma-kick-btn");

const inviteDialog = document.getElementById("invite-dialog");
const inviteCloseBtn = document.getElementById("invite-close-btn");
const inviteFriendsList = document.getElementById("invite-friends-list");

const pauseDialog = document.getElementById("pause-dialog");
const pauseMessage = document.getElementById("pause-message");
const pauseLeaveBtn = document.getElementById("pause-leave-btn");

const gameoverDialog = document.getElementById("gameover-dialog");
const gameoverModeBadge = document.getElementById("gameover-mode-badge");
const gameoverTitle = document.getElementById("gameover-title");
const gameoverScore = document.getElementById("gameover-score");
const gameoverEloCard = document.getElementById("gameover-elo-card");
const gameoverEloTransition = document.getElementById("gameover-elo-transition");
const gameoverEloDelta = document.getElementById("gameover-elo-delta");
const gameoverEloTier = document.getElementById("gameover-elo-tier");
const gameoverStatsWrap = document.getElementById("gameover-stats-wrap");
const gameoverStatsRows = document.getElementById("gameover-stats-rows");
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
let pendingUrlJoinPin = "";
let deferredInstallPrompt = null;
let lastNonZeroVolume = 0.8;
let lastRenderedSettingsKey = "";
let viewedProfileUser = null;
let selectedRoomMember = null;

// Populate static Material & Twemoji icons once
navButtons.play.querySelector(".nav-icon").appendChild(createSvgIcon("basketball", 22));
navButtons.friends.querySelector(".nav-icon").appendChild(createSvgIcon("friends", 22));
navButtons.rankings.querySelector(".nav-icon").appendChild(createSvgIcon("rankings", 22));
navButtons.profile.querySelector(".nav-icon").appendChild(createSvgIcon("person", 22));
for (const slot of document.querySelectorAll(".theme-icon-slot")) {
	setIconContent(slot, slot.dataset.icon, 20);
}
setIconContent(hudFsBtn, "fullscreen", 18);
setIconContent(profileCloseBtn, "close", 20);
setIconContent(memberActionCloseBtn, "close", 20);
setIconContent(inviteCloseBtn, "close", 20);
for (const btn of document.querySelectorAll(".toggle-pw")) {
	setIconContent(btn, "visibility", 18);
}
for (const btn of document.querySelectorAll(".emote-btn")) {
	btn.appendChild(createEmoteNode(btn.dataset.emoji));
}

// Recommend Chromium if Safari / WebKit kernel is detected
function detectSafariKernel() {
	const ua = navigator.userAgent || "";
	const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
	if (isIOS) return { detected: true, isIOS: true };
	const isSafariUA = /Safari/i.test(ua) && !/Chrome|Chromium|CriOS|Edg|EdgiOS|OPR|Firefox|FxiOS|SamsungBrowser|UCBrowser/i.test(ua);
	const isAppleVendor = navigator.vendor === "Apple Computer, Inc.";
	return { detected: isSafariUA || isAppleVendor, isIOS: false };
}

(function initBrowserWarning() {
	const info = detectSafariKernel();
	if (!info.detected) return;
	let dismissed = false;
	try {
		dismissed = sessionStorage.getItem("br_safari_warn_dismissed") === "1";
	} catch (_) {}
	if (dismissed) return;

	const msg = info.isIOS
		? "Safari / WebKit engine detected. This game has known bugs on Safari/WebKit — for the best experience, switch to a Chromium browser (Chrome, Edge, or Brave) on desktop or Android."
		: "Safari (WebKit) detected. Safari has known bugs with this game — we recommend switching to a Chromium browser (Chrome, Edge, or Brave).";

	const banners = [
		document.getElementById("gate-browser-warn"),
		document.getElementById("lobby-browser-warn")
	].filter(Boolean);

	for (const banner of banners) {
		const textEl = banner.querySelector(".browser-warn-text");
		const closeBtn = banner.querySelector(".browser-warn-close");
		if (textEl) textEl.textContent = msg;
		if (closeBtn) {
			setIconContent(closeBtn, "close", 16);
			closeBtn.addEventListener("click", () => {
				for (const b of banners) b.hidden = true;
				try { sessionStorage.setItem("br_safari_warn_dismissed", "1"); } catch (_) {}
			});
		}
		banner.hidden = false;
	}
})();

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
	if (hudVolumeSlider) {
		if (Number(hudVolumeSlider.value) !== pct) hudVolumeSlider.value = String(pct);
		hudVolumeSlider.setAttribute("aria-valuetext", muted ? "Muted" : `${pct}%`);
		syncSliderCSS(hudVolumeSlider);
	}
	const iconName = muted ? "volume_off" : pct < 45 ? "volume_down" : "volume_up";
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
	if (kind === "error") brOnline.playUiSound("error");
	else if (invitePin) brOnline.playUiSound("notify");
	toastTimer = setTimeout(() => {
		toastBanner.hidden = true;
		pendingInvitePin = "";
	}, pendingInvitePin ? 12000 : 3800);
}

function copyText(text, btn, originalLabel) {
	brOnline.playUiSound("click");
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
	if (memberActionDialog.open) memberActionDialog.close();
}

function showErrorPopup(msg) {
	brOnline.playUiSound("error");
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
	if (!brOnline.user && (currentNavPage === "friends" || currentNavPage === "profile")) {
		currentNavPage = "play";
	}
	switchNavPage(currentNavPage, true);
	maybeConsumeUrlPinInvite();
}

function maybeConsumeUrlPinInvite() {
	if (!/^\d{6}$/.test(pendingUrlJoinPin)) return;
	if (!brOnline.peer?.connected) return;
	if (!brOnline.user && !brOnline.isGuestMode) return;
	if (brOnline.phase === "room" || brOnline.phase === "playing" || brOnline.phase === "gameover") return;
	const pin = pendingUrlJoinPin;
	pendingUrlJoinPin = "";
	try {
		const cleaned = new URL(window.location.href);
		cleaned.searchParams.delete("pin");
		window.history.replaceState({}, "", cleaned.toString());
	} catch (_) {}
	brOnline.joinByPin(pin, brOnline.localName);
}

function updateAccountAccessUI() {
	const authed = Boolean(brOnline.user);
	navButtons.friends.hidden = !authed;
	navButtons.profile.hidden = !authed;

	if (authed) {
		const u = brOnline.user;
		accountBtn.textContent = "";
		accountBtn.appendChild(createFlagNode(brOnline.countryCode));
		const lbl = document.createElement("span");
		lbl.className = "account-pill-label";
		lbl.textContent = `${u.nickname} · ${u.elo || 1000} Elo`;
		accountBtn.appendChild(lbl);
		friendsCountBadge.textContent = String(brOnline.friendsData?.friends?.length || 0);
		renderMyProfileSummary(u);
	} else {
		accountBtn.textContent = "";
		accountBtn.appendChild(createFlagNode(brOnline.countryCode));
		const lbl = document.createElement("span");
		lbl.className = "account-pill-label";
		lbl.textContent = "Sign In";
		accountBtn.appendChild(lbl);
	}
}

function renderMyProfileSummary(u) {
	if (!u) return;
	myProfileNickname.textContent = u.nickname;
	myProfileUsername.textContent = `@${u.username}`;
	myProfileTier.textContent = u.tier || "Iron";
	setTierAttr(myProfileTier, u.tier || "Iron");
	myProfileElo.textContent = `${u.elo || 1000} Elo`;
	myProfileWins.textContent = String(u.wins | 0);
	myProfileLosses.textContent = String(u.losses | 0);
	myProfileWinrate.textContent = `${u.winRate | 0}%`;
	const st = u.stats || {};
	myStatLg.textContent = String(st.longGoals | 0);
	myStatSg.textContent = String(st.shortGoals | 0);
	myStatAst.textContent = String(st.assists | 0);
	myStatStl.textContent = String(st.steals | 0);
	if (myStatBlk) myStatBlk.textContent = String(st.blocks | 0);
	myStatReb.textContent = String(st.rebounds | 0);
	myStatTo.textContent = String(st.turnovers | 0);
	if (myStatOg) myStatOg.textContent = String(st.ownGoals | 0);
	if (document.activeElement !== profileNicknameInput) {
		profileNicknameInput.value = u.nickname;
	}
}

function switchNavPage(pageKey, silent = false) {
	if (!brOnline.user && (pageKey === "friends" || pageKey === "profile")) {
		pageKey = "play";
	}
	if (!silent && currentNavPage !== pageKey) {
		brOnline.playUiSound("tab");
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
	else if (pageKey === "profile" && brOnline.user) {
		renderMyProfileSummary(brOnline.user);
		refreshHistory();
	}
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

function renderRoomsList(rooms) {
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
		if (r.ranked) {
			const rk = document.createElement("span");
			rk.className = "tier-badge";
			rk.textContent = "Ranked";
			title.appendChild(rk);
		}
		if (r.hostTier && r.hostTier !== "Guest") {
			const tier = document.createElement("span");
			tier.className = "tier-badge";
			tier.textContent = `${r.hostTier} · ${r.hostElo || 1000}`;
			setTierAttr(tier, r.hostTier);
			title.appendChild(tier);
		}

		const sub = document.createElement("div");
		sub.className = "row-sub";
		sub.appendChild(createSvgIcon(r.hostDevice === "Mobile" ? "smartphone" : "desktop", 14));
		const metaTxt = document.createElement("span");
		const pCount = Number(r.playerCount || 0);
		const maxP = Number(r.maxPlayers || (r.ranked ? 2 : 4));
		const sCount = Number(r.spectatorCount || 0);
		const maxSpec = Number(r.maxSpectators || 6);
		const specText = sCount > 0 ? ` · ${sCount} Watching` : "";
		metaTxt.textContent = `${r.ranked ? "Ranked 1v1" : "No-Grade"} · First to ${r.winScore} · ${pCount}/${maxP} Players${specText}`;
		sub.appendChild(metaTxt);

		main.append(title, sub);

		const actions = document.createElement("div");
		actions.className = "row-actions";

		const isPlaying = r.status === "playing";
		if (isPlaying) {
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
				specBtn.addEventListener("click", () => {
					brOnline.playUiSound("click");
					brOnline.spectateRoom(r.pin, brOnline.localName);
				});
			}
			actions.appendChild(specBtn);
		} else {
			const joinBtn = document.createElement("button");
			joinBtn.type = "button";
			joinBtn.className = "btn-sm";
			if (pCount >= maxP && sCount >= maxSpec) {
				joinBtn.classList.add("btn-ghost");
				joinBtn.textContent = "Full";
				joinBtn.disabled = true;
			} else {
				joinBtn.classList.add("btn-primary");
				joinBtn.textContent = "Join";
				joinBtn.addEventListener("click", () => {
					brOnline.playUiSound("click");
					brOnline.joinByPin(r.pin, brOnline.localName);
				});
			}
			actions.appendChild(joinBtn);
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
			brOnline.playUiSound("ready");
			await brOnline.respondFriendRequest(req.id, true);
			renderFriends(await brOnline.fetchFriends());
		});
		const dec = document.createElement("button");
		dec.type = "button";
		dec.className = "btn-outline btn-xs";
		dec.textContent = "Decline";
		dec.addEventListener("click", async () => {
			brOnline.playUiSound("click");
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
		row.className = "list-row is-clickable";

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
		tier.textContent = `${f.tier} · ${f.elo || 1000}`;
		setTierAttr(tier, f.tier);
		title.append(nameSpan, tier);

		const sub = document.createElement("div");
		sub.className = "row-sub";
		sub.textContent = `@${f.username} · ${f.wins}W-${f.losses}L · ${f.online ? "Online" : "Offline"}`;
		main.append(title, sub);
		main.addEventListener("click", () => openPlayerProfileModal(f.id));

		const actions = document.createElement("div");
		actions.className = "row-actions";

		const profBtn = document.createElement("button");
		profBtn.type = "button";
		profBtn.className = "btn-outline btn-xs";
		profBtn.textContent = "Profile";
		profBtn.addEventListener("click", (e) => {
			e.stopPropagation();
			openPlayerProfileModal(f.id);
		});
		actions.appendChild(profBtn);

		if (f.online) {
			const inv = document.createElement("button");
			inv.type = "button";
			inv.className = "btn-secondary btn-xs";
			inv.textContent = "Invite";
			inv.addEventListener("click", (e) => {
				e.stopPropagation();
				brOnline.playUiSound("click");
				if (brOnline.phase !== "room") {
					brOnline.createLobby(brOnline.localName, f.id);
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
		rem.addEventListener("click", async (e) => {
			e.stopPropagation();
			brOnline.playUiSound("click");
			await brOnline.removeFriend(f.id);
			renderFriends(await brOnline.fetchFriends());
		});
		actions.appendChild(rem);
		row.append(main, actions);
		friendsListEl.appendChild(row);
	}
}

function renderTiersCard(tiers, me) {
	if (!rankTiersGrid) return;
	const list = Array.isArray(tiers) && tiers.length ? tiers : DEFAULT_ELO_TIERS;
	rankTiersGrid.textContent = "";
	const myElo = me ? (me.elo | 0) : -1;
	for (const t of list) {
		const chip = document.createElement("div");
		const isCurrent = Boolean(me && me.tier === t.name);
		const isUnlocked = Boolean(me && myElo >= t.minElo);
		chip.className = `tier-step-chip${isUnlocked ? " is-unlocked" : ""}${isCurrent ? " is-current" : ""}`;
		setTierAttr(chip, t.name);
		const nameEl = document.createElement("span");
		nameEl.className = "tier-step-name";
		nameEl.textContent = t.name;
		const reqEl = document.createElement("span");
		reqEl.className = "tier-step-req";
		reqEl.textContent = t.minElo === 0 ? "< 1000" : `${t.minElo}+`;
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
		setTierAttr(myRankTier, me.tier);
		myRankRecord.textContent = `${me.wins}W-${me.losses}L · ${me.winRate}% WR`;
		myRankElo.textContent = `${me.elo} Elo`;
		if (me.nextTier) {
			const base = me.tierMinElo | 0;
			const span = Math.max(1, me.nextTier.minElo - base);
			const cur = Math.max(0, me.elo - base);
			const pct = Math.min(100, Math.round((cur / span) * 100));
			rankProgressLabel.textContent = `${me.elo} / ${me.nextTier.minElo} Elo · ${me.nextTier.eloNeeded} to ${me.nextTier.name}`;
			rankProgressPct.textContent = `${pct}%`;
			rankTierProgress.max = span;
			rankTierProgress.value = Math.min(span, cur);
		} else {
			rankProgressLabel.textContent = `${me.elo} Elo · Top tier reached`;
			rankProgressPct.textContent = "MAX";
			rankTierProgress.max = 100;
			rankTierProgress.value = 100;
		}
	} else {
		myRankBanner.hidden = true;
	}

	for (const item of res.top) {
		const row = document.createElement("div");
		row.className = "list-row is-clickable";
		row.addEventListener("click", () => openPlayerProfileModal(item.id));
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
		setTierAttr(tier, item.tier);
		title.append(rNum, name, tier);

		const sub = document.createElement("div");
		sub.className = "row-sub";
		sub.textContent = `@${item.username} · ${item.wins}W-${item.losses}L · ${item.winRate}% WR`;
		main.append(title, sub);

		const eloBadge = document.createElement("span");
		eloBadge.className = "rank-wr-pill";
		eloBadge.textContent = `${item.elo} Elo`;
		row.append(main, eloBadge);
		rankingsListEl.appendChild(row);
	}
}

function renderMatchHistoryList(container, list) {
	container.textContent = "";
	if (!Array.isArray(list) || list.length === 0) {
		const empty = document.createElement("div");
		empty.className = "empty-state";
		empty.textContent = "No ranked matches played yet";
		container.appendChild(empty);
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

		if (m.yourStats) {
			const s = m.yourStats;
			const pills = document.createElement("div");
			pills.className = "stat-pills-row";
			for (const txt of [
				`LG ${s.longGoals | 0}`,
				`SG ${s.shortGoals | 0}`,
				`AST ${s.assists | 0}`,
				`STL ${s.steals | 0}`,
				`BLK ${s.blocks | 0}`,
				`REB ${s.rebounds | 0}`,
				`TO ${s.turnovers | 0}`,
				`OG ${s.ownGoals | 0}`
			]) {
				const p = document.createElement("span");
				p.className = "mini-stat-pill";
				p.textContent = txt;
				pills.appendChild(p);
			}
			main.appendChild(pills);
		}

		const actions = document.createElement("div");
		actions.className = "row-actions";
		const psPill = document.createElement("span");
		psPill.className = "history-ps-pill";
		psPill.title = "Performance Score";
		psPill.textContent = `PS ${m.yourPs ?? 0}`;
		const delta = Number(m.eloDelta || 0);
		const deltaPill = document.createElement("span");
		deltaPill.className = `elo-delta-pill ${delta >= 0 ? "is-gain" : "is-loss"}`;
		deltaPill.textContent = `${delta >= 0 ? "+" : ""}${delta}`;
		actions.append(psPill, deltaPill);

		row.append(main, actions);
		container.appendChild(row);
	}
}

async function refreshHistory() {
	if (!brOnline.user) return;
	const res = await brOnline.fetchHistory();
	renderMatchHistoryList(historyListEl, res?.history || []);
}

async function openPlayerProfileModal(userId) {
	if (!userId) return;
	brOnline.playUiSound("open");
	const res = await brOnline.fetchUserProfile(userId);
	if (!res.ok || !res.user) {
		showErrorPopup(res.error || "Could not load player profile.");
		return;
	}
	const u = res.user;
	viewedProfileUser = u;

	profileNicknameEl.textContent = u.nickname;
	profileUsernameEl.textContent = `@${u.username}`;
	profileTierEl.textContent = u.tier || "Iron";
	setTierAttr(profileTierEl, u.tier || "Iron");
	profileEloEl.textContent = `${u.elo || 1000} Elo`;
	profileRankEl.textContent = u.rank ? `#${u.rank}` : "#-";
	profileRecordEl.textContent = `${u.wins | 0}W-${u.losses | 0}L`;
	profileWinrateEl.textContent = `${u.winRate | 0}%`;

	const st = u.stats || {};
	vpStatLg.textContent = String(st.longGoals | 0);
	vpStatSg.textContent = String(st.shortGoals | 0);
	vpStatAst.textContent = String(st.assists | 0);
	vpStatStl.textContent = String(st.steals | 0);
	if (vpStatBlk) vpStatBlk.textContent = String(st.blocks | 0);
	vpStatReb.textContent = String(st.rebounds | 0);
	vpStatTo.textContent = String(st.turnovers | 0);
	if (vpStatOg) vpStatOg.textContent = String(st.ownGoals | 0);

	if (brOnline.user && res.friendStatus === "none") {
		vpAddFriendBtn.hidden = false;
		vpAddFriendBtn.disabled = false;
		vpAddFriendBtn.textContent = "Add Friend";
	} else if (res.friendStatus === "outgoing") {
		vpAddFriendBtn.hidden = false;
		vpAddFriendBtn.disabled = true;
		vpAddFriendBtn.textContent = "Friend Request Sent";
	} else {
		vpAddFriendBtn.hidden = true;
	}

	renderMatchHistoryList(vpHistoryList, res.history || []);
	if (!profileDialog.open) profileDialog.showModal();
}

function openMemberActionModal(member) {
	if (!member) return;
	selectedRoomMember = member;
	brOnline.playUiSound("open");
	maName.textContent = member.name || "Player";
	const handlePart = member.username ? `@${member.username}` : "Guest";
	maSub.textContent = `${handlePart} · ${member.device === "Mobile" ? "Mobile" : "Desktop"} · ${member.rttMs || 0} ms`;
	maTier.textContent = member.tier && member.tier !== "Guest" ? `${member.tier} · ${member.elo || 1000}` : "Guest";
	setTierAttr(maTier, member.tier);

	maProfileBtn.hidden = !member.userId;

	const isSelf = member.id === brOnline.myMemberId;
	const alreadyFriend = member.userId && (brOnline.friendsData?.friends || []).some((f) => f.id === member.userId);
	maFriendBtn.hidden = !(brOnline.user && member.userId && !isSelf && !alreadyFriend);
	maFriendBtn.disabled = false;
	maFriendBtn.textContent = "Add Friend";

	maKickBtn.hidden = !(brOnline.isHost && !isSelf);
	if (!memberActionDialog.open) memberActionDialog.showModal();
}

function renderRoomSettings(settings, isHost, ranked) {
	const s = settings || brOnline.roomSettings;
	const canEdit = isHost && !ranked;
	const keySig = `${canEdit}:${ranked}:${JSON.stringify(s)}`;
	if (keySig === lastRenderedSettingsKey) return;
	lastRenderedSettingsKey = keySig;

	winscoreValue.textContent = String(s.winScore || 5);
	winscoreDec.disabled = !canEdit || s.winScore <= 1;
	winscoreInc.disabled = !canEdit || s.winScore >= 20;
	if (halftimeSwapBtn) {
		const htOn = ranked ? true : Boolean(s.halftimeSwap);
		halftimeSwapBtn.classList.toggle("is-active", htOn);
		halftimeSwapBtn.textContent = htOn ? "On" : "Off";
		halftimeSwapBtn.setAttribute("aria-pressed", htOn ? "true" : "false");
		halftimeSwapBtn.disabled = !canEdit;
		halftimeSwapBtn.onclick = canEdit
			? () => {
				brOnline.playUiSound("toggle");
				brOnline.updateSettings({ ...brOnline.roomSettings, halftimeSwap: !s.halftimeSwap });
			}
			: null;
	}
	settingsLockNote.textContent = ranked
		? "Locked for Ranked 1v1"
		: (isHost ? "Host controls" : "Host sets rules");

	for (const btn of scorePresetBtns) {
		const val = Number(btn.dataset.score);
		btn.classList.toggle("is-active", val === s.winScore);
		btn.disabled = !canEdit;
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
			chip.disabled = !canEdit;
			if (canEdit) {
				chip.addEventListener("click", () => {
					brOnline.playUiSound("toggle");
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

function renderSeatCard(seatKey, player, state) {
	const el = roomSeatEls[seatKey];
	if (!el) return;
	const ranked = Boolean(state.ranked);
	const isBackSeat = seatKey === "redBack" || seatKey === "blueBack";
	el.hidden = ranked && isBackSeat;
	if (el.hidden) return;

	el.textContent = "";
	const isRed = seatKey.startsWith("red");
	el.onclick = null;

	if (player) {
		el.className = `player-slot-card ${isRed ? "seat-red" : "seat-blue"} is-occupied is-clickable`;
		const head = document.createElement("div");
		head.className = "slot-head";
		const badges = document.createElement("div");
		badges.className = "slot-role-badges";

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
		nm.textContent = player.name || "Player";
		ident.append(fs, nm);

		const meta = document.createElement("div");
		meta.className = "slot-meta";
		const dev = document.createElement("span");
		dev.className = "meta-chip";
		setDeviceChip(dev, player.device);
		const tier = document.createElement("span");
		tier.className = "meta-chip";
		tier.textContent = player.tier && player.tier !== "Guest" ? `${player.tier} · ${player.elo || 1000}` : "Guest";
		meta.append(dev, tier);

		el.append(head, ident, meta);
		el.onclick = () => openMemberActionModal(player);
	} else {
		el.className = `player-slot-card ${isRed ? "seat-red" : "seat-blue"} is-empty`;
		const joinBtn = document.createElement("button");
		joinBtn.type = "button";
		joinBtn.className = "seat-empty-btn";
		joinBtn.setAttribute("aria-label", isRed ? "Join Team 1" : "Join Team 2");
		joinBtn.disabled = Boolean(ranked && !brOnline.user);
		if (joinBtn.disabled) {
			joinBtn.title = "Guests cannot play Ranked matches";
		}
		joinBtn.appendChild(createSvgIcon("add", 28));
		joinBtn.addEventListener("click", () => {
			brOnline.playUiSound("click");
			brOnline.setSeat(seatKey);
		});
		el.appendChild(joinBtn);
	}
}

function updateRoomScreen(state) {
	if (!state) return;
	const isHost = Boolean(state.isHost);
	const ranked = Boolean(state.ranked);
	const isPrivate = Boolean(state.isPrivate);
	const seats = state.seats || {};
	const seatedList = [seats.redFront, seats.redBack, seats.blueFront, seats.blueBack].filter(Boolean);
	const spectators = Array.isArray(state.spectators) ? state.spectators : [];
	const maxSpec = state.maxSpectators || 6;

	const hostTitleName = state.hostName || state.host?.name || "Host";
	roomTitle.textContent = `${hostTitleName}'s Room`;
	roomPinBadge.textContent = `PIN ${formatPin(state.pin)}`;
	roomInviteBtn.hidden = !brOnline.user;
	roomFormatBadge.textContent = state.format || (ranked ? "1v1 Ranked" : "Need Teams");

	if (roomPublicBtn && roomPrivateBtn) {
		roomPublicBtn.classList.toggle("is-active", !isPrivate);
		roomPrivateBtn.classList.toggle("is-active", isPrivate);
		roomPublicBtn.setAttribute("aria-pressed", !isPrivate ? "true" : "false");
		roomPrivateBtn.setAttribute("aria-pressed", isPrivate ? "true" : "false");
		roomPublicBtn.disabled = !isHost;
		roomPrivateBtn.disabled = !isHost;
	}

	modeNogradeBtn.classList.toggle("is-active", !ranked);
	modeRankedBtn.classList.toggle("is-active", ranked);
	modeNogradeBtn.disabled = !isHost;
	modeRankedBtn.disabled = !isHost;

	renderSeatCard("redFront", seats.redFront, state);
	renderSeatCard("redBack", seats.redBack, state);
	renderSeatCard("blueFront", seats.blueFront, state);
	renderSeatCard("blueBack", seats.blueBack, state);

	spectatorsCountBadge.textContent = `${spectators.length} / ${maxSpec}`;
	roomSpectatorsList.textContent = "";
	for (const sp of spectators) {
		const card = document.createElement("div");
		card.className = "spectator-slot-card is-occupied is-clickable";
		card.addEventListener("click", () => openMemberActionModal(sp));

		const top = document.createElement("div");
		top.className = "spectator-slot-top";
		top.appendChild(createFlagNode(sp.countryCode));
		const n = document.createElement("span");
		n.className = "spectator-slot-name";
		n.textContent = sp.id === state.myId ? `${sp.name} (You)` : sp.name;
		top.appendChild(n);
		if (sp.isHost) {
			const hb = document.createElement("span");
			hb.className = "slot-role-badge is-host spectator-host-badge";
			hb.textContent = "Host";
			top.appendChild(hb);
		}

		const sub = document.createElement("div");
		sub.className = "spectator-slot-sub";
		sub.appendChild(createSvgIcon(sp.device === "Mobile" ? "smartphone" : "desktop", 13));
		const subTxt = document.createElement("span");
		subTxt.className = "spectator-slot-tier";
		subTxt.textContent = sp.tier && sp.tier !== "Guest" ? `${sp.tier} · ${sp.elo || 1000}` : "Guest";
		const ping = document.createElement("span");
		ping.className = "ping-chip";
		ping.dataset.pingId = sp.id;
		ping.textContent = `${sp.rttMs || 0} ms`;
		sub.append(subTxt, ping);

		card.append(top, sub);
		roomSpectatorsList.appendChild(card);
	}
	if (spectators.length < maxSpec) {
		const card = document.createElement("div");
		card.className = "spectator-slot-card is-empty";
		const btn = document.createElement("button");
		btn.type = "button";
		btn.className = "seat-empty-btn spectator-empty-btn";
		btn.setAttribute("aria-label", "Move to Spectate");
		btn.disabled = state.mySeat === "spectate";
		btn.appendChild(createSvgIcon("add", 22));
		btn.addEventListener("click", () => {
			brOnline.playUiSound("click");
			brOnline.setSeat("spectate");
		});
		card.appendChild(btn);
		roomSpectatorsList.appendChild(card);
	}

	renderRoomSettings(state.settings, isHost, ranked);

	const unreadyPlayer = seatedList.find((p) => !p.isHost && !p.ready);
	if (isHost) {
		startMatchBtn.hidden = false;
		readyToggleBtn.hidden = true;
		startMatchBtn.disabled = !state.canStart || brOnline.startingMatch;
		startMatchBtn.textContent = brOnline.startingMatch ? "Starting..." : "Start Match";
		if (!state.format) {
			roomStatus.textContent = "Need at least 1 player on Team 1 and Team 2.";
		} else if (ranked && state.format !== "1v1") {
			roomStatus.textContent = "Ranked matches are 1v1 only.";
		} else if (unreadyPlayer) {
			roomStatus.textContent = `Waiting for ${unreadyPlayer.name} to press Ready`;
		} else {
			roomStatus.textContent = `${state.format} · All players ready`;
		}
	} else if (state.mySeat === "play") {
		startMatchBtn.hidden = true;
		readyToggleBtn.hidden = false;
		if (state.myReady) {
			readyToggleBtn.textContent = "Ready ✓";
			readyToggleBtn.classList.add("btn-ready-active");
			roomStatus.textContent = state.format ? `${state.format} · Waiting for host` : "Waiting for teams";
		} else {
			readyToggleBtn.textContent = "Ready";
			readyToggleBtn.classList.remove("btn-ready-active");
			roomStatus.textContent = "Press Ready when set";
		}
	} else {
		startMatchBtn.hidden = true;
		readyToggleBtn.hidden = true;
		roomStatus.textContent = state.format ? `Spectating ${state.format} · Waiting for host` : "Spectating · Waiting for players";
	}
}

function renderHudNet(myRttMs, lossPct, fps) {
	const ping = Math.max(0, myRttMs | 0);
	const loss = Math.max(0, Math.min(100, Math.round(Number(lossPct) || 0)));
	const f = Math.max(0, fps | 0) || 60;
	if (hudPing) hudPing.textContent = `${ping} ms`;
	if (hudLoss) {
		hudLoss.textContent = `${loss}% Loss`;
		const cls = loss >= 15 ? "is-bad" : loss >= 5 ? "is-poor" : loss >= 1 ? "is-warn" : "is-good";
		hudLoss.className = `hud-loss ${cls}`;
	}
	if (hudFps) hudFps.textContent = `${f} FPS`;
}

// Name Tags Under Characters (no interference!) + Per-Character Head Emojis
function hideNameTags() {
	playerNameLayer.hidden = true;
	for (let i = 0; i < 4; i++) {
		if (!nameTagEls[i].hidden) nameTagEls[i].hidden = true;
		if (headEmoteEls[i] && !headEmoteEls[i].hidden) headEmoteEls[i].hidden = true;
		lastTagPos[i].x = NaN;
		lastTagPos[i].y = NaN;
		lastHeadEmotes[i] = "";
	}
}

function positionUnderChar(el, x, y) {
	el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, 0%)`;
}

function positionAboveHead(el, x, y) {
	el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -100%)`;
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

function updateNameTags({ coords, emoteCoords, charNames, yourCharIndices, mySide, colorsSwapped = false, emotes }) {
	if (!coords) {
		hideNameTags();
		return;
	}
	let anyVisible = false;
	const vw = cachedVw;
	const vh = cachedVh;
	const mineSet = Array.isArray(yourCharIndices) ? yourCharIndices : [];

	for (let i = 0; i < 4; i++) {
		const c = coords[i];
		const el = nameTagEls[i];
		if (!c || c.valid === false || !el) {
			if (el && !el.hidden) el.hidden = true;
			if (headEmoteEls[i] && !headEmoteEls[i].hidden) headEmoteEls[i].hidden = true;
			continue;
		}
		anyVisible = true;
		const desiredName = (charNames && charNames[i]) || (i < 2 ? "Right" : "Left");
		if (lastTagTexts[i] !== desiredName) {
			lastTagTexts[i] = desiredName;
			el.textContent = desiredName;
		}

		const isRightSide = i < 2;
		const teamSide = isRightSide ? "right" : "left";
		const isRedTeam = (teamSide === "left") !== Boolean(colorsSwapped);
		let targetClass;
		if (mySide === "spectator") {
			targetClass = isRedTeam ? "char-name-tag team-left" : "char-name-tag team-right";
		} else if (mineSet.includes(i)) {
			targetClass = isRedTeam ? "char-name-tag team-left" : "char-name-tag team-right";
		} else if (teamSide === mySide) {
			targetClass = isRedTeam ? "char-name-tag team-left-ally" : "char-name-tag team-right-ally";
		} else {
			targetClass = "char-name-tag team-grey";
		}

		if (lastTagClasses[i] !== targetClass) {
			lastTagClasses[i] = targetClass;
			el.className = targetClass;
		}

		// Anchor straight underneath each character without pushing/colliding other tags
		const x = Math.max(36, Math.min(vw - 36, c.x));
		const y = Math.max(40, Math.min(vh - 28, c.y));

		if (el.hidden) el.hidden = false;
		const prevPos = lastTagPos[i];
		if (!(Math.abs(x - prevPos.x) < 0.25 && Math.abs(y - prevPos.y) < 0.25)) {
			prevPos.x = x;
			prevPos.y = y;
			positionUnderChar(el, x, y);
		}

		// Emote bubble above character head
		const emData = Array.isArray(emotes) ? emotes[i] : null;
		const ec = emoteCoords ? emoteCoords[i] : null;
		const emEl = headEmoteEls[i];
		if (emEl && emData && ec && ec.valid !== false) {
			if (lastHeadEmotes[i] !== emData.emoji) {
				lastHeadEmotes[i] = emData.emoji;
				emEl.textContent = "";
				emEl.appendChild(createEmoteNode(emData.emoji));
			}
			if (emEl.hidden) emEl.hidden = false;
			positionAboveHead(emEl, Math.max(24, Math.min(vw - 24, ec.x)), Math.max(44, Math.min(vh - 40, ec.y)));
		} else if (emEl && !emEl.hidden) {
			emEl.hidden = true;
		}
	}

	if (playerNameLayer.hidden !== !anyVisible) {
		playerNameLayer.hidden = !anyVisible;
	}
}

// Tabs (Auth Gate)
function setupTabGroup(tabs, panels, onSelect) {
	const activate = (idx, focusTab = false) => {
		brOnline.playUiSound("tab");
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

// Dark Mode Toggle & Three-State Theme Controls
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
	brOnline.playUiSound("toggle");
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
		brOnline.playUiSound("toggle");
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

// Keep installed Android PWA fullscreen, or auto-enter fullscreen while in a room (mobile/tablet only), on gesture
document.addEventListener("pointerdown", () => {
	const inRoomFlow = brOnline.phase === "room" || brOnline.phase === "playing" || brOnline.phase === "gameover";
	if ((brOnline.isStandalonePwa() || (inRoomFlow && brOnline.wantAutoFullscreen)) && !document.fullscreenElement && !document.webkitFullscreenElement) {
		brOnline.tryAutoFullscreen();
	}
}, { passive: true });

// Bottom Navigation Wiring
for (const [key, btn] of Object.entries(navButtons)) {
	btn.addEventListener("click", () => switchNavPage(key));
}

// In-game Volume Popover & Slider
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
	if (!hudVolPopover.hidden && !e.target.closest(".popover-wrap")) {
		hudVolPopover.hidden = true;
		hudVolBtn.setAttribute("aria-expanded", "false");
	}
});

syncSliderCSS(hudVolumeSlider);
hudVolumeSlider.addEventListener("input", () => {
	syncSliderCSS(hudVolumeSlider);
	brOnline.setMasterVolume(Number(hudVolumeSlider.value) / 100);
});

hudVolumeSlider.addEventListener("change", () => hudVolumeSlider.blur());
hudVolumeSlider.addEventListener("pointerup", () => hudVolumeSlider.blur());

hudMuteBtn.addEventListener("click", () => {
	if (brOnline.masterVolume > 0.001) {
		lastNonZeroVolume = brOnline.masterVolume;
		brOnline.setMasterVolume(0);
	} else {
		brOnline.setMasterVolume(lastNonZeroVolume > 0.05 ? lastNonZeroVolume : 0.5);
	}
	hudMuteBtn.blur();
});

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
		brOnline.playUiSound("error");
		signinError.textContent = res.error || "Sign in failed.";
		return;
	}
	brOnline.playUiSound("ready");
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
		brOnline.playUiSound("error");
		signupError.textContent = res.error || "Account creation failed.";
		return;
	}
	brOnline.playUiSound("ready");
	signupPassword.value = "";
	enterLobbyShell();
});

guestEntryForm.addEventListener("submit", (e) => {
	e.preventDefault();
	brOnline.playUiSound("click");
	brOnline.enterAsGuest(guestNameInput.value);
	enterLobbyShell();
});

// Top Header Account Pill -> jumps straight to Profile page (or Auth Gate for guests)
accountBtn.addEventListener("click", () => {
	if (brOnline.user) {
		if (!viewRoom.hidden) {
			openPlayerProfileModal(brOnline.user.id);
		} else {
			switchNavPage("profile");
		}
	} else {
		showAuthGate(false);
	}
});

profileCloseBtn.addEventListener("click", () => {
	brOnline.playUiSound("click");
	profileDialog.close();
});
memberActionCloseBtn.addEventListener("click", () => {
	brOnline.playUiSound("click");
	memberActionDialog.close();
});
inviteCloseBtn.addEventListener("click", () => {
	brOnline.playUiSound("click");
	inviteDialog.close();
});

vpAddFriendBtn.addEventListener("click", async () => {
	if (!viewedProfileUser?.username) return;
	brOnline.playUiSound("click");
	const res = await brOnline.addFriend(viewedProfileUser.username);
	if (!res.ok) {
		showErrorPopup(res.error || "Could not send friend request.");
		return;
	}
	vpAddFriendBtn.disabled = true;
	vpAddFriendBtn.textContent = res.accepted ? "Friends ✓" : "Request Sent";
	showToast(res.accepted ? "Friend added" : "Friend request sent");
	brOnline.fetchFriends().then(() => renderFriends(brOnline.friendsData));
});

maProfileBtn.addEventListener("click", () => {
	const uid = selectedRoomMember?.userId;
	memberActionDialog.close();
	if (uid) openPlayerProfileModal(uid);
});

maFriendBtn.addEventListener("click", async () => {
	const uname = selectedRoomMember?.username;
	if (!uname) return;
	brOnline.playUiSound("click");
	const res = await brOnline.addFriend(uname);
	if (!res.ok) {
		showErrorPopup(res.error || "Could not send friend request.");
		return;
	}
	maFriendBtn.disabled = true;
	maFriendBtn.textContent = res.accepted ? "Friends ✓" : "Request Sent";
	showToast(res.accepted ? "Friend added" : "Friend request sent");
	brOnline.fetchFriends().then(() => renderFriends(brOnline.friendsData));
});

maKickBtn.addEventListener("click", () => {
	const mid = selectedRoomMember?.id;
	brOnline.playUiSound("click");
	memberActionDialog.close();
	if (mid) brOnline.kickMember(mid);
});

profileNicknameForm.addEventListener("submit", async (e) => {
	e.preventDefault();
	const res = await brOnline.updateNickname(profileNicknameInput.value.trim());
	if (!res.ok) {
		showErrorPopup(res.error || "Could not update nickname.");
		return;
	}
	brOnline.playUiSound("ready");
	updateAccountAccessUI();
	showToast("Nickname updated");
});

logoutBtn.addEventListener("click", async () => {
	brOnline.playUiSound("click");
	await brOnline.logoutAccount();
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
	brOnline.playUiSound("ready");
	addFriendInput.value = "";
	showToast(res.accepted ? "Friend added" : "Friend request sent");
	brOnline.fetchFriends().then(() => renderFriends(brOnline.friendsData));
});

// Lobby Play Actions
createRoomBtn.addEventListener("click", () => {
	brOnline.playUiSound("open");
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
	brOnline.playUiSound("click");
	brOnline.joinByPin(pin, brOnline.localName);
});

pinInput.addEventListener("input", () => {
	const cleaned = pinInput.value.replace(/\D+/g, "").slice(0, 6);
	if (pinInput.value !== cleaned) pinInput.value = cleaned;
});

// Invite Friend Modal
async function openInviteModal() {
	if (!brOnline.user) return;
	brOnline.playUiSound("open");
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
				brOnline.playUiSound("click");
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
		brOnline.playUiSound("click");
		const pin = pendingInvitePin;
		toastBanner.hidden = true;
		pendingInvitePin = "";
		brOnline.joinByPin(pin, brOnline.localName);
	}
});

toastDeclineBtn.addEventListener("click", () => {
	brOnline.playUiSound("click");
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
roomInviteBtn.addEventListener("click", openInviteModal);

roomPublicBtn?.addEventListener("click", () => {
	brOnline.playUiSound("toggle");
	brOnline.setPrivate(false);
});
roomPrivateBtn?.addEventListener("click", () => {
	brOnline.playUiSound("toggle");
	brOnline.setPrivate(true);
});

modeNogradeBtn.addEventListener("click", () => {
	brOnline.playUiSound("toggle");
	brOnline.setRanked(false);
});
modeRankedBtn.addEventListener("click", () => {
	brOnline.playUiSound("toggle");
	brOnline.setRanked(true);
});

winscoreDec.addEventListener("click", () => {
	brOnline.playUiSound("toggle");
	const next = Math.max(1, (brOnline.roomSettings.winScore || 5) - 1);
	brOnline.updateSettings({ ...brOnline.roomSettings, winScore: next });
});

winscoreInc.addEventListener("click", () => {
	brOnline.playUiSound("toggle");
	const next = Math.min(20, (brOnline.roomSettings.winScore || 5) + 1);
	brOnline.updateSettings({ ...brOnline.roomSettings, winScore: next });
});

for (const btn of scorePresetBtns) {
	btn.addEventListener("click", () => {
		brOnline.playUiSound("toggle");
		const val = Number(btn.dataset.score);
		brOnline.updateSettings({ ...brOnline.roomSettings, winScore: val });
	});
}

startMatchBtn.addEventListener("click", () => {
	brOnline.playUiSound("ready");
	brOnline.hostStartMatch();
});
readyToggleBtn.addEventListener("click", () => {
	brOnline.playUiSound("ready");
	brOnline.toggleRoomReady();
});

roomLeaveBtn.addEventListener("click", () => {
	brOnline.playUiSound("click");
	brOnline.leaveLobbyOrMatch();
	enterLobbyShell();
});

leaveMatchBtn.addEventListener("click", () => {
	brOnline.playUiSound("click");
	brOnline.leaveLobbyOrMatch();
	enterLobbyShell();
});

pauseLeaveBtn.addEventListener("click", () => {
	brOnline.playUiSound("click");
	brOnline.leaveLobbyOrMatch();
	enterLobbyShell();
});

rematchBtn.addEventListener("click", () => {
	brOnline.playUiSound("ready");
	rematchBtn.disabled = true;
	brOnline.requestRematch();
});

backRoomBtn.addEventListener("click", () => {
	brOnline.playUiSound("click");
	brOnline.returnToRoom();
});
backLobbyBtn.addEventListener("click", () => {
	brOnline.playUiSound("click");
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
			renderRoomsList(rooms);
			if (user && friends) renderFriends(friends);
			refreshRankings();
			if (user) refreshHistory();
			maybeConsumeUrlPinInvite();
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
	showMatchInvite(msg) {
		const who = msg.fromName || "Friend";
		showToast(`${who} invited you! (PIN ${formatPin(msg.pin)})`, "info", msg.pin);
	},
	enterLobby() {
		if (spectatorReactionLayer) spectatorReactionLayer.textContent = "";
		if (brOnline.user || brOnline.isGuestMode) enterLobbyShell();
		else showAuthGate(false);
	},
	enterRoom(state) {
		if (spectatorReactionLayer) spectatorReactionLayer.textContent = "";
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
	enterMatch({ side, isSpectator, format, ranked, colorsSwapped = false, localName, myRttMs, lossPct = 0, fps }) {
		authGate.hidden = true;
		appShell.hidden = true;
		closeMatchModals();
		rematchBtn.disabled = false;
		rematchBtn.hidden = Boolean(isSpectator);
		rematchBtn.textContent = "Rematch";
		gameoverStatus.textContent = "";

		const tagMode = ranked ? "Ranked" : (format || "1v1");
		if (isSpectator || side === "spectator") {
			hudRole.textContent = `Spectating · ${tagMode}`;
			hudRole.className = "hud-pill";
			emoteBar.hidden = false;
		} else {
			const sideLabel = side === "left" ? "Left" : "Right";
			const isRedTeam = (side === "left") !== Boolean(colorsSwapped);
			hudRole.textContent = localName ? `${localName} · ${sideLabel} (${tagMode})` : sideLabel;
			hudRole.className = isRedTeam ? "hud-pill team-left" : "hud-pill team-right";
			emoteBar.hidden = false;
		}
		renderHudNet(myRttMs, lossPct, fps);

		onlineHud.hidden = false;
	},
	updateHud(myRttMs, lossPct, fps) {
		renderHudNet(myRttMs, lossPct, fps);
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
			pauseMessage.textContent = "Another player left the tab. Paused until they return...";
		} else if (localAway && remoteAway) {
			pauseMessage.textContent = "Players away. Paused...";
		} else {
			pauseMessage.textContent = "Paused while tab is inactive.";
		}
		if (!pauseDialog.open) pauseDialog.showModal();
	},
	showGameOver({ winnerSide, winnerName, ranked, format, colorsSwapped = false, mySide, isSpectator, isHost, myUserId, p1Score, p2Score, leftName, rightName, stats, eloResult, rematchTotal = 2, forfeit = false, forfeitReason = "", roomClosed = false }) {
		onlineHud.hidden = true;
		emoteBar.hidden = true;
		if (spectatorReactionLayer) spectatorReactionLayer.textContent = "";
		hideNameTags();
		if (pauseDialog.open) pauseDialog.close();

		gameoverModeBadge.hidden = false;
		gameoverModeBadge.textContent = ranked ? "Ranked 1v1" : (format || "1v1").toUpperCase();
		gameoverScore.textContent = `${p2Score} — ${p1Score}`;

		// Elo summary for Ranked 1v1
		let myEloSide = null;
		if (ranked && eloResult) {
			if (mySide === "left") myEloSide = eloResult.left;
			else if (mySide === "right") myEloSide = eloResult.right;
			else if (myUserId && eloResult.left?.userId === myUserId) myEloSide = eloResult.left;
			else if (myUserId && eloResult.right?.userId === myUserId) myEloSide = eloResult.right;
		}
		if (myEloSide) {
			gameoverEloCard.hidden = false;
			gameoverEloTransition.textContent = `${myEloSide.before} → ${myEloSide.after}`;
			const d = myEloSide.delta | 0;
			gameoverEloDelta.className = `elo-delta-pill ${d >= 0 ? "is-gain" : "is-loss"}`;
			gameoverEloDelta.textContent = `${d >= 0 ? "+" : ""}${d} Elo`;
			gameoverEloTier.textContent = myEloSide.tierBefore !== myEloSide.tierAfter
				? `${myEloSide.tierBefore} → ${myEloSide.tierAfter}`
				: myEloSide.tierAfter;
			setTierAttr(gameoverEloTier, myEloSide.tierAfter);
		} else {
			gameoverEloCard.hidden = true;
		}

		// Unified horizontal box score for all formats (1v1, 1v2, 2v2)
		const playersList = Array.isArray(stats?.players) ? stats.players : [];
		if (playersList.length > 0) {
			gameoverStatsWrap.hidden = false;
			gameoverStatsRows.textContent = "";

			const boxWrap = document.createElement("div");
			boxWrap.className = "boxscore-wrap";
			const maxPs = playersList.reduce((m, p) => Math.max(m, Number(p.ps) || 0), 0);
			const myMemberId = brOnline.myMemberId;
			const isMulti = format !== "1v1" && playersList.length > 2;

			const colHead = document.createElement("div");
			colHead.className = "boxscore-grid is-head";
			for (const h of ["Player", "LG", "SG", "AST", "STL", "BLK", "REB", "TO", "OG", "PS"]) {
				const s = document.createElement("span");
				s.className = h === "Player" ? "" : (h === "PS" ? "boxscore-ps-head" : "boxscore-num");
				if (h === "PS") s.title = "Performance Score (Overall)";
				s.textContent = h;
				colHead.appendChild(s);
			}
			boxWrap.appendChild(colHead);

			const buildPlayerRow = (p) => {
				const isRedTeam = (p.side === "left") !== Boolean(colorsSwapped);
				const isMe = Boolean(myMemberId && p.id === myMemberId);
				const row = document.createElement("div");
				row.className = `boxscore-grid is-row ${isRedTeam ? "is-team-red" : "is-team-blue"}${isMe ? " is-me" : ""}`;

				const pCell = document.createElement("div");
				pCell.className = "boxscore-player";
				if (p.countryCode) pCell.appendChild(createFlagNode(p.countryCode));
				const nSpan = document.createElement("span");
				nSpan.className = "boxscore-player-name";
				nSpan.textContent = p.name || "Player";
				pCell.appendChild(nSpan);
				if (maxPs > 0 && (Number(p.ps) || 0) === maxPs) {
					const mvp = document.createElement("span");
					mvp.className = "boxscore-mvp";
					mvp.textContent = "MVP";
					pCell.appendChild(mvp);
				}
				row.appendChild(pCell);

				for (const val of [p.longGoals, p.shortGoals, p.assists, p.steals, p.blocks, p.rebounds, p.turnovers, p.ownGoals]) {
					const c = document.createElement("span");
					c.className = "boxscore-num";
					c.textContent = String(val | 0);
					row.appendChild(c);
				}
				const psCell = document.createElement("span");
				psCell.className = "boxscore-ps";
				psCell.title = "Performance Score (Overall)";
				psCell.textContent = String(p.ps ?? 0);
				row.appendChild(psCell);
				return row;
			};

			if (!isMulti) {
				const sec = document.createElement("div");
				sec.className = "boxscore-team";
				for (const p of playersList) {
					sec.appendChild(buildPlayerRow(p));
				}
				boxWrap.appendChild(sec);
			} else {
				const renderTeamGroup = (teamSide, teamLabel, teamScore) => {
					const list = playersList.filter((p) => p.side === teamSide);
					if (list.length === 0) return;
					const isRedTeam = (teamSide === "left") !== Boolean(colorsSwapped);
					const sec = document.createElement("div");
					sec.className = "boxscore-team";

					const head = document.createElement("div");
					head.className = `boxscore-team-head ${isRedTeam ? "is-left" : "is-right"}`;
					const tName = document.createElement("span");
					tName.textContent = teamLabel;
					const tScore = document.createElement("span");
					tScore.textContent = String(teamScore | 0);
					head.append(tName, tScore);
					sec.appendChild(head);

					for (const p of list) {
						sec.appendChild(buildPlayerRow(p));
					}
					boxWrap.appendChild(sec);
				};
				renderTeamGroup("left", leftName, p2Score);
				renderTeamGroup("right", rightName, p1Score);
			}

			gameoverStatsRows.appendChild(boxWrap);
		} else {
			gameoverStatsWrap.hidden = true;
		}

		backLobbyBtn.textContent = roomClosed ? "Lobby" : "Leave";

		if (forfeit) {
			if (isSpectator || mySide === "spectator") {
				const wName = winnerName || (winnerSide === "left" ? leftName : rightName);
				gameoverTitle.textContent = `${wName} Wins`;
			} else {
				const youWon = winnerSide === mySide;
				gameoverTitle.textContent = youWon ? "You Win" : "You Lose";
			}
			rematchBtn.hidden = true;
			backRoomBtn.hidden = Boolean(roomClosed);
			gameoverStatus.textContent = forfeitReason || "Opponent left the match.";
			gameoverStatus.hidden = false;
			if (!gameoverDialog.open) gameoverDialog.showModal();
			(backRoomBtn.hidden ? backLobbyBtn : backRoomBtn).focus();
		} else if (isSpectator || mySide === "spectator") {
			const wName = winnerName || (winnerSide === "left" ? leftName : rightName);
			gameoverTitle.textContent = `${wName} Wins`;
			rematchBtn.hidden = true;
			backRoomBtn.hidden = Boolean(roomClosed);
			gameoverStatus.textContent = "";
			gameoverStatus.hidden = true;
			if (!gameoverDialog.open) gameoverDialog.showModal();
			(backRoomBtn.hidden ? backLobbyBtn : backRoomBtn).focus();
		} else {
			const youWon = winnerSide === mySide;
			gameoverTitle.textContent = youWon ? "You Win" : "You Lose";
			rematchBtn.hidden = false;
			rematchBtn.disabled = false;
			rematchBtn.textContent = "Rematch";
			backRoomBtn.hidden = false;
			gameoverStatus.textContent = "";
			gameoverStatus.hidden = true;
			if (!gameoverDialog.open) gameoverDialog.showModal();
			rematchBtn.focus();
		}
	},
	showHalftimeNotice({ badge = "HALF TIME", title = "SWITCHING SIDES", durationMs = 2600 } = {}) {
		if (!halftimeBanner) return;
		if (halftimeBannerTimer) {
			clearTimeout(halftimeBannerTimer);
			halftimeBannerTimer = null;
		}
		if (halftimeLeaveTimer) {
			clearTimeout(halftimeLeaveTimer);
			halftimeLeaveTimer = null;
		}
		const dur = Math.max(1200, Number(durationMs) || 2600);
		if (halftimeBadge) halftimeBadge.textContent = badge;
		if (halftimeTitle) halftimeTitle.textContent = title;
		halftimeBanner.classList.remove("is-visible", "is-leaving");
		halftimeBanner.hidden = false;
		void halftimeBanner.offsetWidth;
		halftimeBanner.classList.add("is-visible");
		const leaveAt = Math.max(600, dur - 280);
		halftimeLeaveTimer = setTimeout(() => {
			halftimeBanner.classList.remove("is-visible");
			halftimeBanner.classList.add("is-leaving");
			halftimeLeaveTimer = null;
		}, leaveAt);
		halftimeBannerTimer = setTimeout(() => {
			halftimeBanner.classList.remove("is-visible", "is-leaving");
			halftimeBanner.hidden = true;
			halftimeBannerTimer = null;
		}, dur);
	},
	hideHalftimeNotice() {
		if (halftimeBannerTimer) {
			clearTimeout(halftimeBannerTimer);
			halftimeBannerTimer = null;
		}
		if (halftimeLeaveTimer) {
			clearTimeout(halftimeLeaveTimer);
			halftimeLeaveTimer = null;
		}
		if (halftimeBanner) {
			halftimeBanner.classList.remove("is-visible", "is-leaving");
			halftimeBanner.hidden = true;
		}
	},
	spawnSpectatorReaction(emoji) {
		if (!spectatorReactionLayer || !emoji) return;
		while (spectatorReactionLayer.childElementCount >= 24) {
			spectatorReactionLayer.firstElementChild?.remove();
		}
		const item = document.createElement("div");
		item.className = "spectator-reaction-item";
		const rx = 4 + Math.round(Math.random() * 18);
		const sway = (Math.random() < 0.5 ? -1 : 1) * (5 + Math.round(Math.random() * 5));
		const swayDur = (1.1 + Math.random() * 0.5).toFixed(2);
		item.style.setProperty("--rx", `${rx}px`);
		item.style.setProperty("--sway", `${sway}px`);
		item.style.setProperty("--sway-dur", `${swayDur}s`);
		const bob = document.createElement("div");
		bob.className = "spectator-reaction-bob";
		bob.appendChild(createEmoteNode(emoji));
		item.appendChild(bob);
		spectatorReactionLayer.appendChild(item);
		const cleanup = () => {
			item.remove();
		};
		item.addEventListener("animationend", cleanup, { once: true });
		setTimeout(cleanup, 2700);
	},
	updateRematchState(localReady, readyCount = 0, totalCount = 2, isSpectator = false, returnedNames = [], rematchDisabled = false) {
		const isDisabled = Boolean(rematchDisabled || returnedNames.length > 0);
		const returnedNote = returnedNames.length > 0
			? `${returnedNames.join(", ")} returned to room.`
			: (isDisabled ? "Rematch unavailable." : "");
		if (isSpectator) {
			if (readyCount >= totalCount && !isDisabled) {
				gameoverStatus.hidden = false;
				gameoverStatus.textContent = "Starting rematch...";
			} else if (returnedNote) {
				gameoverStatus.hidden = false;
				gameoverStatus.textContent = returnedNote;
			} else if (readyCount > 0) {
				gameoverStatus.hidden = false;
				gameoverStatus.textContent = `Rematch ${readyCount}/${totalCount}`;
			} else {
				gameoverStatus.hidden = true;
				gameoverStatus.textContent = "";
			}
			return;
		}
		if (isDisabled) {
			rematchBtn.disabled = true;
			rematchBtn.textContent = "Rematch";
		} else if (localReady) {
			rematchBtn.disabled = true;
			rematchBtn.textContent = `Rematch Ready (${readyCount}/${totalCount})`;
		} else {
			rematchBtn.disabled = false;
			rematchBtn.textContent = readyCount > 0 ? `Rematch (${readyCount}/${totalCount})` : "Rematch";
		}
		if (readyCount >= totalCount && !isDisabled) {
			gameoverStatus.hidden = false;
			gameoverStatus.textContent = "Starting rematch...";
		} else if (returnedNote) {
			gameoverStatus.hidden = false;
			gameoverStatus.textContent = returnedNote;
		} else {
			gameoverStatus.hidden = true;
			gameoverStatus.textContent = "";
		}
	},
	onDisconnected(reason) {
		if (spectatorReactionLayer) spectatorReactionLayer.textContent = "";
		hideNameTags();
		if (brOnline.user || brOnline.isGuestMode) enterLobbyShell();
		else showAuthGate(false);
		showToast(reason || "Connection lost.", "error");
	}
};

brOnline.registerUI(uiBridge);
showAuthGate(Boolean(brOnline.authToken));
brOnline.startNetwork();

setTimeout(() => {
	if (!authGate.hidden && !gateLoading.hidden) {
		showAuthGate(false);
	}
}, 3000);

const params = new URLSearchParams(window.location.search);
const urlPin = (params.get("pin") || "").replace(/\D+/g, "").slice(0, 6);
if (urlPin.length === 6) {
	pinInput.value = urlPin;
	pendingUrlJoinPin = urlPin;
}
