import { brOnline, sanitizePlayerName } from "./game-sync.js";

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

// Elements
const appShell = document.getElementById("app-shell");
const viewLobby = document.getElementById("view-lobby");
const viewRoom = document.getElementById("view-room");

const serverStatusPill = document.getElementById("server-status-pill");
const serverPingText = document.getElementById("server-ping-text");
const lobbyMuteBtn = document.getElementById("lobby-mute-btn");
const lobbyVolumeSlider = document.getElementById("lobby-volume-slider");
const installPwaBtn = document.getElementById("install-pwa-btn");
const accountBtn = document.getElementById("account-btn");

const toastBanner = document.getElementById("toast-banner");
const toastText = document.getElementById("toast-text");
const toastActions = document.getElementById("toast-actions");
const toastAcceptBtn = document.getElementById("toast-accept-btn");
const toastDeclineBtn = document.getElementById("toast-decline-btn");

const guestNameBar = document.getElementById("guest-name-bar");
const playerNameInput = document.getElementById("player-name-input");
const createRoomBtn = document.getElementById("create-room-btn");
const joinPinForm = document.getElementById("join-pin-form");
const pinInput = document.getElementById("pin-input");
const roomsCountBadge = document.getElementById("rooms-count-badge");
const roomsListEl = document.getElementById("rooms-list");

// Social tabs
const lobbyTabs = [
	document.getElementById("tab-friends"),
	document.getElementById("tab-rankings"),
	document.getElementById("tab-history")
];
const lobbyPanels = [
	document.getElementById("panel-friends"),
	document.getElementById("panel-rankings"),
	document.getElementById("panel-history")
];
const friendsGuestGate = document.getElementById("friends-guest-gate");
const friendsAuthedBox = document.getElementById("friends-authed-box");
const addFriendForm = document.getElementById("add-friend-form");
const addFriendInput = document.getElementById("add-friend-input");
const friendRequestsList = document.getElementById("friend-requests-list");
const friendsListEl = document.getElementById("friends-list");
const myRankBanner = document.getElementById("my-rank-banner");
const rankingsListEl = document.getElementById("rankings-list");
const historyGuestGate = document.getElementById("history-guest-gate");
const historyListEl = document.getElementById("history-list");

// Room view
const roomLeaveBtn = document.getElementById("room-leave-btn");
const roomPinBadge = document.getElementById("room-pin-badge");
const copyPinBtn = document.getElementById("copy-pin-btn");
const copyLinkBtn = document.getElementById("copy-link-btn");
const joinRequestsBar = document.getElementById("join-requests-bar");
const joinRequestsList = document.getElementById("join-requests-list");
const roomHostFlag = document.getElementById("room-host-flag");
const roomHostName = document.getElementById("room-host-name");
const roomHostPing = document.getElementById("room-host-ping");
const roomHostDevice = document.getElementById("room-host-device");
const roomHostTier = document.getElementById("room-host-tier");

const roomGuestStatus = document.getElementById("room-guest-status");
const roomGuestPing = document.getElementById("room-guest-ping");
const roomGuestEmptyActions = document.getElementById("room-guest-empty-actions");
const roomInviteBtn = document.getElementById("room-invite-btn");
const roomGuestFilled = document.getElementById("room-guest-filled");
const roomGuestFlag = document.getElementById("room-guest-flag");
const roomGuestName = document.getElementById("room-guest-name");
const roomGuestDevice = document.getElementById("room-guest-device");
const roomGuestTier = document.getElementById("room-guest-tier");
const kickGuestBtn = document.getElementById("kick-guest-btn");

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

// HUD & In-Game Overlays
const onlineHud = document.getElementById("online-hud");
const hudRole = document.getElementById("hud-role");
const hudNet = document.getElementById("hud-net");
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

// Dialogs
const authDialog = document.getElementById("auth-dialog");
const authCloseBtn = document.getElementById("auth-close-btn");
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

let toastTimer = null;
let pendingInvitePin = "";
let pendingRequests = [];
let deferredInstallPrompt = null;
let lastNonZeroVolume = 0.8;

// Helpers
function formatPin(pin) {
	const s = String(pin || "").trim();
	return s.length === 6 ? `${s.slice(0, 3)} ${s.slice(3)}` : s;
}

function deviceLabel(dev) {
	return dev === "Mobile" ? "📱 Mobile" : "💻 Desktop";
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
	const icon = muted ? "🔇" : pct < 45 ? "🔉" : "🔊";
	if (lobbyMuteBtn) lobbyMuteBtn.textContent = icon;
	if (hudMuteBtn) hudMuteBtn.textContent = icon;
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
			btn.textContent = "Copied!";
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

function getActiveGuestName() {
	const cleaned = sanitizePlayerName(playerNameInput.value, "Player");
	return brOnline.setGuestName(cleaned);
}

// View Switching
function showLobbyScreen() {
	appShell.hidden = false;
	viewLobby.hidden = false;
	viewRoom.hidden = true;
	onlineHud.hidden = true;
	emoteBar.hidden = true;
	hideNameTags();
	closeMatchModals();
}

function showRoomScreen(state) {
	appShell.hidden = false;
	viewLobby.hidden = true;
	viewRoom.hidden = false;
	onlineHud.hidden = true;
	emoteBar.hidden = true;
	hideNameTags();
	closeMatchModals();
	updateRoomScreen(state);
}

// Account / Social Rendering
function renderAccountHeader() {
	const user = brOnline.user;
	if (user) {
		accountBtn.textContent = `${brOnline.flag} ${user.nickname} · ${user.wins}W`;
		guestNameBar.hidden = true;
		friendsGuestGate.hidden = true;
		friendsAuthedBox.hidden = false;
		historyGuestGate.hidden = true;
		historyListEl.hidden = false;
	} else {
		accountBtn.textContent = `${brOnline.flag} Sign In`;
		guestNameBar.hidden = false;
		playerNameInput.value = brOnline.localName || "Player";
		friendsGuestGate.hidden = false;
		friendsAuthedBox.hidden = true;
		historyGuestGate.hidden = false;
		historyListEl.hidden = true;
	}
}

function renderRoomsList(rooms, pendingPin = "") {
	const list = Array.isArray(rooms) ? rooms : [];
	roomsCountBadge.textContent = String(list.length);
	roomsListEl.textContent = "";

	if (list.length === 0) {
		const empty = document.createElement("div");
		empty.className = "empty-state";
		empty.textContent = "No rooms open";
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
		const nameSpan = document.createElement("span");
		nameSpan.className = "row-name";
		nameSpan.textContent = `${r.hostFlag || "🌐"} ${r.hostName}`;
		title.appendChild(nameSpan);
		if (r.hostTier && r.hostTier !== "Guest") {
			const tier = document.createElement("span");
			tier.className = "tier-badge";
			tier.textContent = r.hostTier;
			title.appendChild(tier);
		}

		const sub = document.createElement("div");
		sub.className = "row-sub";
		const statusText = r.playerCount >= 2 ? "Full" : "Open";
		sub.textContent = `${deviceLabel(r.hostDevice)} · First to ${r.winScore} · ${statusText}`;

		main.append(title, sub);

		const actions = document.createElement("div");
		actions.className = "row-actions";
		const btn = document.createElement("button");
		btn.type = "button";
		btn.className = "btn-sm";

		if (pendingPin === r.pin) {
			btn.classList.add("btn-outline");
			btn.textContent = "Cancel";
			btn.addEventListener("click", () => brOnline.cancelPendingJoin());
		} else if (r.playerCount >= 2 || r.status !== "waiting") {
			btn.classList.add("btn-ghost");
			btn.textContent = r.status === "playing" ? "In Match" : "Full";
			btn.disabled = true;
		} else {
			btn.classList.add("btn-secondary");
			btn.textContent = "Request";
			btn.addEventListener("click", () => {
				brOnline.requestJoinRoom(r.pin, getActiveGuestName());
				renderRoomsList(list, r.pin);
			});
		}

		actions.appendChild(btn);
		row.append(main, actions);
		roomsListEl.appendChild(row);
	}
}

function renderFriends(data) {
	if (!brOnline.user) return;
	const friends = data?.friends || [];
	const incoming = data?.incoming || [];

	friendRequestsList.textContent = "";
	friendRequestsList.hidden = incoming.length === 0;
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
		dec.className = "btn-ghost btn-xs";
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
		empty.textContent = "No friends yet";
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
		const nameSpan = document.createElement("span");
		nameSpan.className = "row-name";
		nameSpan.textContent = `${f.flag ? f.flag + " " : ""}${f.nickname}`;
		const tier = document.createElement("span");
		tier.className = "tier-badge";
		tier.textContent = f.tier;
		title.append(dot, nameSpan, tier);

		const sub = document.createElement("div");
		sub.className = "row-sub";
		sub.textContent = `@${f.username} · ${f.wins}W-${f.losses}L${f.online ? " · Online" : " · Offline"}`;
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
					brOnline.createLobby(getActiveGuestName());
					setTimeout(() => brOnline.inviteFriend(f.id), 350);
				} else {
					brOnline.inviteFriend(f.id);
				}
			});
			actions.appendChild(inv);
		}
		const rem = document.createElement("button");
		rem.type = "button";
		rem.className = "btn-danger-outline btn-xs";
		rem.textContent = "✕";
		rem.setAttribute("aria-label", `Remove ${f.nickname}`);
		rem.addEventListener("click", async () => {
			await brOnline.removeFriend(f.id);
			renderFriends(await brOnline.fetchFriends());
		});
		actions.appendChild(rem);
		row.append(main, actions);
		friendsListEl.appendChild(row);
	}
}

async function refreshRankings() {
	const res = await brOnline.fetchLeaderboard();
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
		myRankBanner.hidden = false;
		myRankBanner.textContent = `Your Rank: #${res.me.rank} · ${res.me.tier} (${res.me.wins}W-${res.me.losses}L)`;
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
		sub.textContent = `@${item.username} · ${item.wins}W-${item.losses}L (${item.winRate}%)`;
		main.append(title, sub);
		row.appendChild(main);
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
		sub.textContent = `First to ${m.winScore} · ${timeAgo(m.playedAt)} ago`;
		main.append(title, sub);
		row.appendChild(main);
		historyListEl.appendChild(row);
	}
}

// Room Customization & Requests
function renderRoomSettings(settings, isHost) {
	const s = settings || brOnline.roomSettings;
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
						if (current.size <= 1) return; // keep at least one selected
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
	const isHost = brOnline.role === "host";
	joinRequestsList.textContent = "";
	joinRequestsBar.hidden = !isHost || pendingRequests.length === 0;
	if (!isHost) return;

	for (const req of pendingRequests) {
		const item = document.createElement("div");
		item.className = "request-item";
		const p = req.player || {};
		const txt = document.createElement("span");
		txt.textContent = `${p.flag || "🌐"} ${p.name || "Player"} · ${deviceLabel(p.device)} · ${p.rttMs || 0} ms`;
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

function updateRoomScreen(state) {
	if (!state) return;
	const isHost = state.role === "host";
	roomPinBadge.textContent = `PIN ${formatPin(state.pin)}`;

	const host = state.host || {};
	roomHostFlag.textContent = host.flag || "🌐";
	roomHostName.textContent = host.name || "Host";
	roomHostPing.textContent = `${host.rttMs || 0} ms`;
	roomHostDevice.textContent = deviceLabel(host.device);
	roomHostTier.textContent = host.tier && host.tier !== "Guest" ? `${host.tier} (${host.wins || 0}W)` : "Guest";

	const guest = state.guest;
	const hasGuest = Boolean(state.remoteJoined && guest);
	roomGuestEmptyActions.hidden = hasGuest;
	roomGuestFilled.hidden = !hasGuest;
	roomGuestPing.hidden = !hasGuest;
	roomInviteBtn.hidden = !(isHost && !hasGuest && brOnline.user);

	if (hasGuest) {
		roomGuestFlag.textContent = guest.flag || "🌐";
		roomGuestName.textContent = guest.name || "Opponent";
		roomGuestPing.textContent = `${guest.rttMs || 0} ms`;
		roomGuestDevice.textContent = deviceLabel(guest.device);
		roomGuestTier.textContent = guest.tier && guest.tier !== "Guest" ? `${guest.tier} (${guest.wins || 0}W)` : "Guest";
		kickGuestBtn.hidden = !isHost;

		if (state.guestReady) {
			roomGuestStatus.textContent = "✓ Ready";
			roomGuestStatus.className = "slot-role-badge is-ready";
		} else {
			roomGuestStatus.textContent = "Not Ready";
			roomGuestStatus.className = "slot-role-badge";
		}
	} else {
		roomGuestStatus.textContent = "Empty";
		roomGuestStatus.className = "slot-role-badge";
		kickGuestBtn.hidden = true;
	}

	renderRoomSettings(state.settings, isHost);
	renderJoinRequests();

	if (isHost) {
		startMatchBtn.hidden = false;
		readyToggleBtn.hidden = true;
		startMatchBtn.disabled = !(hasGuest && state.guestReady);
		if (!hasGuest) {
			roomStatus.textContent = "Share the PIN or invite a friend to start.";
		} else if (!state.guestReady) {
			roomStatus.textContent = `Waiting for ${guest.name} to press Ready...`;
		} else {
			roomStatus.textContent = `${guest.name} is ready!`;
		}
	} else {
		startMatchBtn.hidden = true;
		readyToggleBtn.hidden = false;
		if (state.guestReady) {
			readyToggleBtn.textContent = "✓ Ready";
			readyToggleBtn.classList.add("btn-ready-active");
			roomStatus.textContent = `Waiting for ${host.name} to start...`;
		} else {
			readyToggleBtn.textContent = "Ready";
			readyToggleBtn.classList.remove("btn-ready-active");
			roomStatus.textContent = "Press Ready when set.";
		}
	}
}

// Name Tags & Floating Emotes
function hideNameTags() {
	playerNameLayer.hidden = true;
	for (let i = 0; i < 4; i++) {
		if (!nameTagEls[i].hidden) nameTagEls[i].hidden = true;
		lastTagPos[i].x = NaN;
		lastTagPos[i].y = NaN;
	}
	emoteLeftEl.hidden = true;
	emoteRightEl.hidden = true;
}

function positionBubble(el, x, y, offsetY = 0) {
	el.style.transform = `translate3d(${x.toFixed(1)}px, ${(y + offsetY).toFixed(1)}px, 0) translate(-50%, -100%)`;
}

function updateNameTags({ coords, leftName, rightName, mySide, emotes }) {
	if (!coords) {
		hideNameTags();
		return;
	}
	let anyVisible = false;
	const placed = [];
	const vw = window.innerWidth;
	const vh = window.innerHeight;

	// indices 0,1 = Right Team (blue); indices 2,3 = Left Team (red)
	for (let i = 0; i < 4; i++) {
		const c = coords[i];
		const el = nameTagEls[i];
		if (!c || !el) {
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

		// Highlight player's own team in side color (Left=Red, Right=Blue), keep opponent grey
		const isMyTeam = (isRightSide && mySide === "right") || (!isRightSide && mySide === "left");
		const targetClass = isMyTeam
			? (mySide === "left" ? "char-name-tag team-left" : "char-name-tag team-right")
			: "char-name-tag team-grey";
		if (lastTagClasses[i] !== targetClass) {
			lastTagClasses[i] = targetClass;
			el.className = targetClass;
		}

		let x = Math.max(40, Math.min(vw - 40, c.x));
		let y = Math.max(54, Math.min(vh - 10, c.y));
		for (let j = 0; j < placed.length; j++) {
			const prev = placed[j];
			if (Math.abs(x - prev.x) < 56 && Math.abs(y - prev.y) < 20) {
				y = Math.max(54, prev.y - 20);
			}
		}
		placed.push({ x, y });

		if (el.hidden) el.hidden = false;
		const prevPos = lastTagPos[i];
		if (!(Math.abs(x - prevPos.x) < 0.25 && Math.abs(y - prevPos.y) < 0.25)) {
			prevPos.x = x;
			prevPos.y = y;
			positionBubble(el, x, y);
		}
	}

	// Render global emotes above each team's lead character head
	const leftAnchor = !nameTagEls[2].hidden ? lastTagPos[2] : lastTagPos[3];
	const rightAnchor = !nameTagEls[0].hidden ? lastTagPos[0] : lastTagPos[1];

	if (emotes?.left && Number.isFinite(leftAnchor?.x)) {
		if (emoteLeftEl.textContent !== emotes.left.emoji) emoteLeftEl.textContent = emotes.left.emoji;
		emoteLeftEl.hidden = false;
		positionBubble(emoteLeftEl, leftAnchor.x, leftAnchor.y, -24);
	} else {
		emoteLeftEl.hidden = true;
	}

	if (emotes?.right && Number.isFinite(rightAnchor?.x)) {
		if (emoteRightEl.textContent !== emotes.right.emoji) emoteRightEl.textContent = emotes.right.emoji;
		emoteRightEl.hidden = false;
		positionBubble(emoteRightEl, rightAnchor.x, rightAnchor.y, -24);
	} else {
		emoteRightEl.hidden = true;
	}

	if (playerNameLayer.hidden !== !anyVisible) {
		playerNameLayer.hidden = !anyVisible;
	}
}

// Tabs Wiring (modern-web-guidance: tabs)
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

setupTabGroup(lobbyTabs, lobbyPanels, (idx) => {
	if (idx === 0 && brOnline.user) brOnline.fetchFriends().then(() => renderFriends(brOnline.friendsData));
	else if (idx === 1) refreshRankings();
	else if (idx === 2 && brOnline.user) refreshHistory();
});

const activateAuthTab = setupTabGroup(authTabs, [signinForm, signupForm], () => {
	signinError.textContent = "";
	signupError.textContent = "";
});

// Event Listeners
for (const slider of [lobbyVolumeSlider, hudVolumeSlider]) {
	syncSliderCSS(slider);
	slider.addEventListener("input", () => {
		syncSliderCSS(slider);
		brOnline.setMasterVolume(Number(slider.value) / 100);
	});
}

for (const muteBtn of [lobbyMuteBtn, hudMuteBtn]) {
	muteBtn.addEventListener("click", () => {
		if (brOnline.masterVolume > 0.001) {
			lastNonZeroVolume = brOnline.masterVolume;
			brOnline.setMasterVolume(0);
		} else {
			brOnline.setMasterVolume(lastNonZeroVolume > 0.05 ? lastNonZeroVolume : 0.8);
		}
	});
}

hudFsBtn.addEventListener("click", () => brOnline.toggleFullscreen());

// Show Password toggles
for (const btn of document.querySelectorAll(".toggle-pw")) {
	btn.addEventListener("click", () => {
		const target = document.getElementById(btn.dataset.target);
		if (!target) return;
		const showing = target.type === "text";
		target.type = showing ? "password" : "text";
		btn.textContent = showing ? "Show" : "Hide";
	});
}

// Account / Profile Modals
function openAuthModal(tabIdx = 0) {
	activateAuthTab(tabIdx, false);
	if (!authDialog.open) authDialog.showModal();
}

function openProfileModal() {
	const u = brOnline.user;
	if (!u) {
		openAuthModal(0);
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
	else openAuthModal(0);
});

for (const el of document.querySelectorAll(".open-auth-trigger")) {
	el.addEventListener("click", () => openAuthModal(0));
}

authCloseBtn.addEventListener("click", () => authDialog.close());
profileCloseBtn.addEventListener("click", () => profileDialog.close());
inviteCloseBtn.addEventListener("click", () => inviteDialog.close());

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
	authDialog.close();
	renderAccountHeader();
	brOnline.fetchFriends().then(() => renderFriends(brOnline.friendsData));
	refreshRankings();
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
	authDialog.close();
	renderAccountHeader();
	brOnline.fetchFriends().then(() => renderFriends(brOnline.friendsData));
	refreshRankings();
});

profileNicknameForm.addEventListener("submit", async (e) => {
	e.preventDefault();
	const res = await brOnline.updateNickname(profileNicknameInput.value.trim());
	if (!res.ok) {
		showErrorPopup(res.error || "Could not update nickname.");
		return;
	}
	openProfileModal();
	renderAccountHeader();
});

logoutBtn.addEventListener("click", async () => {
	await brOnline.logoutAccount();
	profileDialog.close();
	renderAccountHeader();
	refreshRankings();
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
	showToast(res.accepted ? "Friend added!" : "Friend request sent!");
	brOnline.fetchFriends().then(() => renderFriends(brOnline.friendsData));
});

// Guest Name Input
playerNameInput.addEventListener("change", () => {
	playerNameInput.value = getActiveGuestName();
});

// Lobby Actions
createRoomBtn.addEventListener("click", () => {
	pendingRequests = [];
	brOnline.createLobby(getActiveGuestName());
});

joinPinForm.addEventListener("submit", (e) => {
	e.preventDefault();
	const pin = pinInput.value.replace(/\D+/g, "").slice(0, 6);
	pinInput.value = pin;
	if (!/^\d{6}$/.test(pin)) {
		showErrorPopup("Enter a 6-digit PIN.");
		return;
	}
	brOnline.joinByPin(pin, getActiveGuestName());
});

pinInput.addEventListener("input", () => {
	const cleaned = pinInput.value.replace(/\D+/g, "").slice(0, 6);
	if (pinInput.value !== cleaned) pinInput.value = cleaned;
});

// Invite Friend Modal inside Room
roomInviteBtn.addEventListener("click", async () => {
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
			title.textContent = `${f.flag || "🌐"} ${f.nickname}`;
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
});

toastAcceptBtn.addEventListener("click", () => {
	if (pendingInvitePin) {
		const pin = pendingInvitePin;
		toastBanner.hidden = true;
		pendingInvitePin = "";
		brOnline.joinByPin(pin, getActiveGuestName());
	}
});

toastDeclineBtn.addEventListener("click", () => {
	toastBanner.hidden = true;
	pendingInvitePin = "";
});

// Room Controls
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

kickGuestBtn.addEventListener("click", () => brOnline.kickGuest());
startMatchBtn.addEventListener("click", () => brOnline.hostStartMatch());
readyToggleBtn.addEventListener("click", () => brOnline.toggleRoomReady());

roomLeaveBtn.addEventListener("click", () => {
	pendingRequests = [];
	brOnline.leaveLobbyOrMatch();
	showLobbyScreen();
});

leaveMatchBtn.addEventListener("click", () => {
	brOnline.leaveLobbyOrMatch();
	showLobbyScreen();
});

pauseLeaveBtn.addEventListener("click", () => {
	brOnline.leaveLobbyOrMatch();
	showLobbyScreen();
});

rematchBtn.addEventListener("click", () => {
	rematchBtn.disabled = true;
	brOnline.requestRematch();
});

backRoomBtn.addEventListener("click", () => brOnline.returnToRoom());
backLobbyBtn.addEventListener("click", () => {
	brOnline.leaveLobbyOrMatch();
	showLobbyScreen();
});

// Quick Emoji Bar
for (const btn of document.querySelectorAll(".emote-btn")) {
	btn.addEventListener("click", () => {
		brOnline.sendEmote(btn.dataset.emoji);
	});
}

// Keep Escape from silently dismissing paused/gameover dialogs
for (const dlg of [pauseDialog, gameoverDialog]) {
	dlg.addEventListener("cancel", (e) => e.preventDefault());
	dlg.addEventListener("close", () => { dlg.returnValue = ""; });
}

// PWA Install prompt (Android Chrome)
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

// Bridge for game-sync.js
const uiBridge = {
	setVolumeUI,
	updateServerConnection(connected, rttMs) {
		serverStatusPill.classList.toggle("is-online", connected);
		serverPingText.textContent = connected ? `${rttMs || 0} ms` : "Offline";
	},
	onWelcome({ user, rooms, friends }) {
		renderAccountHeader();
		renderRoomsList(rooms, brOnline.pendingJoinPin);
		if (user && friends) renderFriends(friends);
		refreshRankings();
		if (user) refreshHistory();
	},
	onProfileUpdate(user) {
		void user;
		renderAccountHeader();
		refreshRankings();
		refreshHistory();
	},
	onFriendsUpdate(friends) {
		renderFriends(friends);
	},
	renderRoomsList,
	showToast,
	showError: showErrorPopup,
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
		const who = `${msg.fromFlag || "🌐"} ${msg.fromName || "Friend"}`;
		showToast(`${who} invited you! (PIN ${formatPin(msg.pin)})`, "info", msg.pin);
	},
	enterLobby() {
		pendingRequests = [];
		showLobbyScreen();
	},
	enterRoom(state) {
		showRoomScreen(state);
	},
	updateRoom(state) {
		if (!viewRoom.hidden) {
			updateRoomScreen(state);
		}
	},
	enterMatch({ side, localName, myRttMs, oppRttMs, fps }) {
		appShell.hidden = true;
		closeMatchModals();
		rematchBtn.disabled = false;
		rematchBtn.textContent = "Rematch (Swap Sides)";
		gameoverStatus.textContent = "";

		const sideLabel = side === "left" ? "Left (Red)" : "Right (Blue)";
		hudRole.textContent = localName ? `${localName} · ${sideLabel}` : sideLabel;
		hudRole.className = side === "left" ? "hud-pill team-left" : "hud-pill team-right";
		hudNet.textContent = `You ${myRttMs || 0} ms · Opp ${oppRttMs || 0} ms · ${fps || 60} FPS`;

		onlineHud.hidden = false;
		emoteBar.hidden = false;
	},
	updateHud(myRttMs, oppRttMs, fps) {
		hudNet.textContent = `You ${myRttMs || 0} ms · Opp ${oppRttMs || 0} ms · ${fps || 60} FPS`;
	},
	updateNameTags,
	hideNameTags,
	setTabPause(paused, localAway, remoteAway) {
		if (!paused) {
			if (pauseDialog.open) pauseDialog.close();
			return;
		}
		if (remoteAway && !localAway) {
			pauseMessage.textContent = "Opponent left the tab. Paused until they return...";
		} else if (localAway && remoteAway) {
			pauseMessage.textContent = "Both players away. Paused...";
		} else {
			pauseMessage.textContent = "Paused while tab is inactive.";
		}
		if (!pauseDialog.open) pauseDialog.showModal();
	},
	showGameOver({ winnerSide, mySide, p1Score, p2Score, leftName, rightName }) {
		onlineHud.hidden = true;
		emoteBar.hidden = true;
		hideNameTags();
		if (pauseDialog.open) pauseDialog.close();
		const youWon = winnerSide === mySide;
		gameoverTitle.textContent = youWon ? "You Win" : "You Lose";
		gameoverScore.textContent = `${leftName} ${p2Score} — ${p1Score} ${rightName}`;
		gameoverStatus.textContent = "Both players click Rematch to play again (0/2)";
		rematchBtn.disabled = false;
		rematchBtn.textContent = "Rematch (Swap Sides)";
		if (!gameoverDialog.open) gameoverDialog.showModal();
		rematchBtn.focus();
	},
	updateRematchState(localReady, remoteReady, remoteName = "Opponent") {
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
		showLobbyScreen();
		showToast(reason || "Connection lost.", "error");
	}
};

brOnline.registerUI(uiBridge);
showLobbyScreen();
renderAccountHeader();
brOnline.startNetwork();

// Auto-fill invite PIN from URL if shared
const params = new URLSearchParams(window.location.search);
const urlPin = (params.get("pin") || "").replace(/\D+/g, "").slice(0, 6);
if (urlPin.length === 6) {
	pinInput.value = urlPin;
}
