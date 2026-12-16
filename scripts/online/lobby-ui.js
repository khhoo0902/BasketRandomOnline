import { brOnline, sanitizePlayerName } from "./game-sync.js";

const NAME_STORAGE_KEY = "br_online_player_name";

const lobbyDialog = document.getElementById("lobby-dialog");
const pauseDialog = document.getElementById("pause-dialog");
const gameoverDialog = document.getElementById("gameover-dialog");
const errorDialog = document.getElementById("error-dialog");

const homeView = document.getElementById("lobby-home");
const waitingView = document.getElementById("lobby-waiting");
const roomView = document.getElementById("lobby-room");
const waitingHeading = document.getElementById("waiting-heading");
const pinDisplayWrap = document.getElementById("pin-display-wrap");
const pinDisplay = document.getElementById("pin-display");
const copyPinBtn = document.getElementById("copy-pin-btn");
const copyLinkBtn = document.getElementById("copy-link-btn");
const lobbyStatus = document.getElementById("lobby-status");
const playerNameInput = document.getElementById("player-name-input");
const createRoomBtn = document.getElementById("create-room-btn");
const cancelWaitBtn = document.getElementById("cancel-wait-btn");
const joinForm = document.getElementById("join-form");
const pinInput = document.getElementById("pin-input");
const joinRoomBtn = document.getElementById("join-room-btn");

const roomPinBadge = document.getElementById("room-pin-badge");
const roomNetBadge = document.getElementById("room-net-badge");
const roomLeftName = document.getElementById("room-left-name");
const roomRightName = document.getElementById("room-right-name");
const roomLeftStatus = document.getElementById("room-left-status");
const roomRightStatus = document.getElementById("room-right-status");
const roomStatus = document.getElementById("room-status");
const startMatchBtn = document.getElementById("start-match-btn");
const readyToggleBtn = document.getElementById("ready-toggle-btn");
const roomLeaveBtn = document.getElementById("room-leave-btn");

const pauseMessage = document.getElementById("pause-message");
const pauseLeaveBtn = document.getElementById("pause-leave-btn");

const errorMessage = document.getElementById("error-message");
const errorOkBtn = document.getElementById("error-ok-btn");

const onlineHud = document.getElementById("online-hud");
const hudPin = document.getElementById("hud-pin");
const hudRole = document.getElementById("hud-role");
const hudNet = document.getElementById("hud-net");
const leaveMatchBtn = document.getElementById("leave-match-btn");

const playerNameLayer = document.getElementById("player-name-layer");
const nameTagEls = [
	document.getElementById("tag-p1"),
	document.getElementById("tag-p2"),
	document.getElementById("tag-p3"),
	document.getElementById("tag-p4")
];
const lastTagTexts = ["", "", "", ""];
const lastTagPos = [
	{ x: NaN, y: NaN },
	{ x: NaN, y: NaN },
	{ x: NaN, y: NaN },
	{ x: NaN, y: NaN }
];

const gameoverTitle = document.getElementById("gameover-title");
const gameoverScore = document.getElementById("gameover-score");
const gameoverStatus = document.getElementById("gameover-status");
const rematchBtn = document.getElementById("rematch-btn");
const backRoomBtn = document.getElementById("back-room-btn");
const backLobbyBtn = document.getElementById("back-lobby-btn");

let focusAfterErrorEl = null;
const dirtyFields = new WeakSet();

function linkErrorDescribedBy(el, shown) {
	const errorId = el.dataset.error;
	if (!errorId) return;
	const ids = (el.getAttribute("aria-describedby") || "")
		.split(/\s+/)
		.filter((id) => id && id !== errorId);
	if (shown) ids.push(errorId);
	if (ids.length) el.setAttribute("aria-describedby", ids.join(" "));
	else el.removeAttribute("aria-describedby");
}

function setFieldInvalidState(el, msg) {
	if (msg) {
		el.setCustomValidity(msg);
		el.setAttribute("aria-invalid", "true");
		el.classList.add("user-invalid-fallback");
		linkErrorDescribedBy(el, true);
	} else {
		el.setCustomValidity("");
		el.setAttribute("aria-invalid", "false");
		el.classList.remove("user-invalid-fallback");
		linkErrorDescribedBy(el, false);
	}
}

function formatPin(pin) {
	const s = String(pin || "").trim();
	return s.length === 6 ? `${s.slice(0, 3)} ${s.slice(3)}` : s;
}

function showHomeView() {
	homeView.hidden = false;
	waitingView.hidden = true;
	roomView.hidden = true;
	lobbyStatus.textContent = "";
	joinRoomBtn.disabled = false;
}

function showWaitingView(mode, pin) {
	homeView.hidden = true;
	waitingView.hidden = false;
	roomView.hidden = true;
	if (mode === "host") {
		waitingHeading.textContent = "Share this 6-digit PIN";
		pinDisplayWrap.hidden = false;
		const hasPin = /^\d{6}$/.test(String(pin || ""));
		pinDisplay.textContent = hasPin ? formatPin(pin) : "------";
		copyPinBtn.hidden = false;
		copyLinkBtn.hidden = false;
		copyPinBtn.disabled = !hasPin;
		copyLinkBtn.disabled = !hasPin;
	} else {
		waitingHeading.textContent = `Joining Lobby ${formatPin(pin)}`;
		pinDisplayWrap.hidden = true;
		copyPinBtn.hidden = true;
		copyLinkBtn.hidden = true;
	}
}

function showRoomView(state) {
	homeView.hidden = true;
	waitingView.hidden = true;
	roomView.hidden = false;
	updateRoomView(state);
}

function updateRoomView(state) {
	if (!state) return;
	roomPinBadge.textContent = `PIN ${formatPin(state.pin)}`;
	roomNetBadge.textContent = `Server · ${state.rttMs || 0} ms`;

	roomLeftName.textContent = state.guestName || "Opponent";
	roomRightName.textContent = state.hostName || "Host";

	roomRightStatus.textContent = "Host";
	roomRightStatus.className = "room-badge is-host";

	if (state.role === "host" && !state.remoteJoined) {
		roomLeftStatus.textContent = "Joining...";
		roomLeftStatus.className = "room-badge";
	} else if (state.guestReady) {
		roomLeftStatus.textContent = "✓ Ready";
		roomLeftStatus.className = "room-badge is-ready";
	} else {
		roomLeftStatus.textContent = "Not Ready";
		roomLeftStatus.className = "room-badge";
	}

	if (state.role === "host") {
		startMatchBtn.hidden = false;
		readyToggleBtn.hidden = true;
		if (!state.remoteJoined) {
			roomStatus.textContent = "Exchanging player info...";
		} else if (state.guestReady) {
			roomStatus.textContent = `${state.guestName} is ready! Press Start Match.`;
		} else {
			roomStatus.textContent = `Waiting for ${state.guestName} (or press Start Match anytime).`;
		}
	} else {
		startMatchBtn.hidden = true;
		readyToggleBtn.hidden = false;
		if (state.guestReady) {
			readyToggleBtn.textContent = "✓ Ready (Click to Unready)";
			readyToggleBtn.classList.add("btn-ready-active");
			roomStatus.textContent = `You are ready! Waiting for ${state.hostName} to start...`;
		} else {
			readyToggleBtn.textContent = "Ready";
			readyToggleBtn.classList.remove("btn-ready-active");
			roomStatus.textContent = `Press Ready when set. Waiting for ${state.hostName} to start...`;
		}
	}
}

function openLobbyModal() {
	onlineHud.hidden = true;
	hideNameTags();
	if (pauseDialog.open) pauseDialog.close();
	if (gameoverDialog.open) gameoverDialog.close();
	if (!lobbyDialog.open) lobbyDialog.showModal();
}

function closeMatchModals() {
	if (lobbyDialog.open) lobbyDialog.close();
	if (pauseDialog.open) pauseDialog.close();
	if (gameoverDialog.open) gameoverDialog.close();
}

function showErrorPopup(msg, focusTargetEl = null) {
	focusAfterErrorEl = focusTargetEl;
	errorMessage.textContent = msg;
	if (!errorDialog.open) {
		errorDialog.showModal();
	}
	errorOkBtn.focus();
}

function getTrimmedName() {
	return playerNameInput.value.replace(/\s+/g, " ").trim();
}

function validateName() {
	const cleaned = getTrimmedName();
	const chars = Array.from(cleaned);
	if (chars.length === 0) {
		const msg = "Please enter your player name (1–16 characters).";
		setFieldInvalidState(playerNameInput, msg);
		return msg;
	}
	if (chars.length > 16) {
		const msg = "Player name must be 16 characters or fewer.";
		setFieldInvalidState(playerNameInput, msg);
		return msg;
	}
	setFieldInvalidState(playerNameInput, "");
	return "";
}

function persistName(name) {
	const safe = sanitizePlayerName(name, "");
	if (safe) {
		playerNameInput.value = safe;
		try {
			localStorage.setItem(NAME_STORAGE_KEY, safe);
		} catch (_) {}
	}
	return safe;
}

function validatePin() {
	const raw = pinInput.value.trim();
	const valid = /^\d{6}$/.test(raw);
	if (!valid) {
		const msg = raw.length === 0
			? "Please enter a 6-digit lobby PIN."
			: "Lobby PIN must be exactly 6 digits (0–9).";
		setFieldInvalidState(pinInput, msg);
		return msg;
	}
	setFieldInvalidState(pinInput, "");
	return "";
}

function copyText(text, btn, originalLabel) {
	if (navigator.clipboard && navigator.clipboard.writeText) {
		navigator.clipboard.writeText(text).then(() => {
			btn.textContent = "Copied!";
			setTimeout(() => { btn.textContent = originalLabel; }, 1400);
		}).catch(() => {});
	}
}

function hideNameTags() {
	playerNameLayer.hidden = true;
	for (let i = 0; i < 4; i++) {
		if (!nameTagEls[i].hidden) nameTagEls[i].hidden = true;
		lastTagPos[i].x = NaN;
		lastTagPos[i].y = NaN;
	}
}

function updateNameTags(coords, hostName, guestName) {
	if (!coords) {
		hideNameTags();
		return;
	}
	let anyVisible = false;
	const placed = [];
	const vw = window.innerWidth;
	const vh = window.innerHeight;

	for (let i = 0; i < 4; i++) {
		const c = coords[i];
		const el = nameTagEls[i];
		if (!c || !el) {
			if (el && !el.hidden) el.hidden = true;
			continue;
		}
		anyVisible = true;
		const desiredName = i < 2 ? (hostName || "Host") : (guestName || "Guest");
		if (lastTagTexts[i] !== desiredName) {
			lastTagTexts[i] = desiredName;
			el.textContent = desiredName;
		}
		let x = Math.max(40, Math.min(vw - 40, c.x));
		let y = Math.max(56, Math.min(vh - 10, c.y));

		for (let j = 0; j < placed.length; j++) {
			const prev = placed[j];
			if (Math.abs(x - prev.x) < 56 && Math.abs(y - prev.y) < 20) {
				y = Math.max(56, prev.y - 20);
			}
		}
		placed.push({ x, y });

		if (el.hidden) el.hidden = false;
		const prevPos = lastTagPos[i];
		if (!(Math.abs(x - prevPos.x) < 0.25 && Math.abs(y - prevPos.y) < 0.25)) {
			prevPos.x = x;
			prevPos.y = y;
			el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -100%)`;
		}
	}

	if (playerNameLayer.hidden !== !anyVisible) {
		playerNameLayer.hidden = !anyVisible;
	}
}

for (const dlg of [lobbyDialog, pauseDialog, gameoverDialog]) {
	dlg.addEventListener("cancel", (e) => {
		e.preventDefault();
	});
	dlg.addEventListener("close", () => {
		dlg.returnValue = "";
	});
}

errorDialog.addEventListener("close", () => {
	errorDialog.returnValue = "";
	if (focusAfterErrorEl && lobbyDialog.open && !homeView.hidden) {
		const target = focusAfterErrorEl;
		focusAfterErrorEl = null;
		target.focus();
	} else {
		focusAfterErrorEl = null;
	}
});

playerNameInput.addEventListener("input", () => {
	dirtyFields.add(playerNameInput);
	setFieldInvalidState(playerNameInput, "");
});

playerNameInput.addEventListener("blur", () => {
	if (dirtyFields.has(playerNameInput)) {
		validateName();
	}
});

pinInput.addEventListener("input", () => {
	dirtyFields.add(pinInput);
	const cleaned = pinInput.value.replace(/\D+/g, "").slice(0, 6);
	if (pinInput.value !== cleaned) {
		pinInput.value = cleaned;
	}
	setFieldInvalidState(pinInput, "");
});

pinInput.addEventListener("blur", () => {
	if (dirtyFields.has(pinInput) && pinInput.value.length > 0) {
		validatePin();
	}
});

createRoomBtn.addEventListener("click", () => {
	const nameErr = validateName();
	if (nameErr) {
		showErrorPopup(nameErr, playerNameInput);
		return;
	}
	const safeName = persistName(getTrimmedName());
	const pin = brOnline.createLobby(safeName);
	showWaitingView("host", pin);
	lobbyStatus.textContent = "Connecting to game server...";
});

joinForm.addEventListener("submit", (e) => {
	e.preventDefault();
	if (e.isComposing) return;
	const nameErr = validateName();
	if (nameErr) {
		showErrorPopup(nameErr, playerNameInput);
		return;
	}
	const pinErr = validatePin();
	if (pinErr) {
		showErrorPopup(pinErr, pinInput);
		return;
	}
	const safeName = persistName(getTrimmedName());
	const pin = pinInput.value.trim();
	joinRoomBtn.disabled = true;
	showWaitingView("guest", pin);
	lobbyStatus.textContent = "Looking up host...";
	brOnline.joinLobby(pin, safeName);
});

cancelWaitBtn.addEventListener("click", () => {
	brOnline.leaveLobbyOrMatch();
	showHomeView();
	createRoomBtn.focus();
});

copyPinBtn.addEventListener("click", () => {
	copyText(brOnline.pin, copyPinBtn, "Copy PIN");
});

copyLinkBtn.addEventListener("click", () => {
	const url = new URL(window.location.href);
	url.searchParams.set("pin", brOnline.pin);
	copyText(url.toString(), copyLinkBtn, "Copy Invite Link");
});

startMatchBtn.addEventListener("click", () => {
	brOnline.hostStartMatch();
});

readyToggleBtn.addEventListener("click", () => {
	brOnline.toggleRoomReady();
});

roomLeaveBtn.addEventListener("click", () => {
	brOnline.leaveLobbyOrMatch();
	showHomeView();
	openLobbyModal();
	playerNameInput.focus();
});

leaveMatchBtn.addEventListener("click", () => {
	brOnline.leaveLobbyOrMatch();
	showHomeView();
	openLobbyModal();
});

pauseLeaveBtn.addEventListener("click", () => {
	brOnline.leaveLobbyOrMatch();
	showHomeView();
	openLobbyModal();
});

rematchBtn.addEventListener("click", () => {
	rematchBtn.disabled = true;
	brOnline.requestRematch();
});

backRoomBtn.addEventListener("click", () => {
	brOnline.returnToRoom();
});

backLobbyBtn.addEventListener("click", () => {
	brOnline.leaveLobbyOrMatch();
	showHomeView();
	openLobbyModal();
});

const uiBridge = {
	setStatus(msg) {
		lobbyStatus.textContent = msg;
	},
	setPin(pin) {
		const hasPin = /^\d{6}$/.test(String(pin || ""));
		pinDisplay.textContent = hasPin ? formatPin(pin) : "------";
		copyPinBtn.disabled = !hasPin;
		copyLinkBtn.disabled = !hasPin;
	},
	showError(msg) {
		showHomeView();
		openLobbyModal();
		showErrorPopup(msg, pinInput);
	},
	enterRoom(state) {
		onlineHud.hidden = true;
		hideNameTags();
		if (pauseDialog.open) pauseDialog.close();
		if (gameoverDialog.open) gameoverDialog.close();
		showRoomView(state);
		if (!lobbyDialog.open) lobbyDialog.showModal();
		if (state?.role === "host") {
			startMatchBtn.focus();
		} else {
			readyToggleBtn.focus();
		}
	},
	updateRoom(state) {
		if (!roomView.hidden) {
			updateRoomView(state);
		}
	},
	enterMatch(role, pin, localName = "") {
		closeMatchModals();
		rematchBtn.disabled = false;
		rematchBtn.textContent = "Rematch";
		gameoverStatus.textContent = "";
		hudPin.textContent = `PIN ${formatPin(pin)}`;
		const sideLabel = role === "host" ? "Right" : "Left";
		hudRole.textContent = localName
			? `You: ${localName} (${sideLabel})`
			: `You: ${sideLabel} Team`;
		hudRole.className = role === "host" ? "hud-pill team-right" : "hud-pill team-left";
		onlineHud.hidden = false;
	},
	updateHud(rttMs, fps) {
		hudNet.textContent = `${rttMs || 0} ms · Server · ${fps || 60} FPS`;
	},
	updateNameTags(coords, hostName, guestName) {
		updateNameTags(coords, hostName, guestName);
	},
	hideNameTags() {
		hideNameTags();
	},
	setTabPause(paused, localAway, remoteAway) {
		if (!paused) {
			if (pauseDialog.open) pauseDialog.close();
			return;
		}
		if (remoteAway && !localAway) {
			pauseMessage.textContent = "Opponent left the page. Game paused until they come back.";
		} else if (localAway && remoteAway) {
			pauseMessage.textContent = "Both players left the page. Game paused until everyone returns.";
		} else {
			pauseMessage.textContent = "Game paused while tab is inactive.";
		}
		if (!pauseDialog.open) pauseDialog.showModal();
	},
	showGameOver(winner, p1Score, p2Score, role, hostName = "Right", guestName = "Left") {
		onlineHud.hidden = true;
		hideNameTags();
		if (pauseDialog.open) pauseDialog.close();
		const youWon =
			(role === "host" && winner === 1) ||
			(role === "guest" && winner === 2);
		gameoverTitle.textContent = youWon ? "You Win" : "You Lose";
		gameoverScore.textContent = `${guestName} ${p2Score} — ${p1Score} ${hostName}`;
		gameoverStatus.textContent = "Both players must click Rematch to play again. (0/2)";
		rematchBtn.disabled = false;
		rematchBtn.textContent = "Rematch";
		if (!gameoverDialog.open) gameoverDialog.showModal();
		rematchBtn.focus();
	},
	updateRematchState(localReady, remoteReady, remoteName = "Opponent") {
		if (localReady) {
			rematchBtn.disabled = true;
			rematchBtn.textContent = "Rematch Requested";
		} else {
			rematchBtn.disabled = false;
			rematchBtn.textContent = "Rematch";
		}
		if (localReady && remoteReady) {
			gameoverStatus.textContent = "2/2 ready! Starting rematch...";
		} else if (localReady && !remoteReady) {
			gameoverStatus.textContent = `1/2 ready — Waiting for ${remoteName} to click Rematch...`;
		} else if (!localReady && remoteReady) {
			gameoverStatus.textContent = `${remoteName} wants a rematch! Click Rematch (1/2).`;
		} else {
			gameoverStatus.textContent = "Both players must click Rematch to play again. (0/2)";
		}
	},
	setGameOverStatus(msg) {
		gameoverStatus.textContent = msg;
	},
	onDisconnected(reason) {
		hideNameTags();
		showHomeView();
		openLobbyModal();
		showErrorPopup(reason || "Connection lost.", null);
	}
};

brOnline.registerUI(uiBridge);

try {
	const savedName = localStorage.getItem(NAME_STORAGE_KEY);
	if (savedName) {
		playerNameInput.value = sanitizePlayerName(savedName, "");
	}
} catch (_) {}

const params = new URLSearchParams(window.location.search);
const urlPin = (params.get("pin") || "").replace(/\D+/g, "").slice(0, 6);
if (urlPin.length === 6) {
	pinInput.value = urlPin;
}

showHomeView();
openLobbyModal();
if (!getTrimmedName()) {
	playerNameInput.focus();
} else if (urlPin.length === 6) {
	joinRoomBtn.focus();
} else {
	createRoomBtn.focus();
}
