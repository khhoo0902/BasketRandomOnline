import { brOnline } from "./game-sync.js";

const lobbyDialog = document.getElementById("lobby-dialog");
const pauseDialog = document.getElementById("pause-dialog");
const gameoverDialog = document.getElementById("gameover-dialog");
const errorDialog = document.getElementById("error-dialog");

const homeView = document.getElementById("lobby-home");
const waitingView = document.getElementById("lobby-waiting");
const waitingHeading = document.getElementById("waiting-heading");
const pinDisplayWrap = document.getElementById("pin-display-wrap");
const pinDisplay = document.getElementById("pin-display");
const copyPinBtn = document.getElementById("copy-pin-btn");
const copyLinkBtn = document.getElementById("copy-link-btn");
const lobbyStatus = document.getElementById("lobby-status");
const createRoomBtn = document.getElementById("create-room-btn");
const cancelWaitBtn = document.getElementById("cancel-wait-btn");
const fairModeCheckbox = document.getElementById("fair-mode-checkbox");
const joinForm = document.getElementById("join-form");
const pinInput = document.getElementById("pin-input");
const joinRoomBtn = document.getElementById("join-room-btn");

const pauseMessage = document.getElementById("pause-message");
const pauseLeaveBtn = document.getElementById("pause-leave-btn");

const errorMessage = document.getElementById("error-message");
const errorOkBtn = document.getElementById("error-ok-btn");

const onlineHud = document.getElementById("online-hud");
const hudPin = document.getElementById("hud-pin");
const hudRole = document.getElementById("hud-role");
const hudNet = document.getElementById("hud-net");
const leaveMatchBtn = document.getElementById("leave-match-btn");

const gameoverTitle = document.getElementById("gameover-title");
const gameoverScore = document.getElementById("gameover-score");
const gameoverStatus = document.getElementById("gameover-status");
const rematchBtn = document.getElementById("rematch-btn");
const backLobbyBtn = document.getElementById("back-lobby-btn");

let pinFocusAfterError = false;

function formatPin(pin) {
	const s = String(pin || "").trim();
	return s.length === 6 ? `${s.slice(0, 3)} ${s.slice(3)}` : s;
}

function showHomeView() {
	homeView.hidden = false;
	waitingView.hidden = true;
	lobbyStatus.textContent = "";
	joinRoomBtn.disabled = false;
}

function showWaitingView(mode, pin) {
	homeView.hidden = true;
	waitingView.hidden = false;
	if (mode === "host") {
		waitingHeading.textContent = "Share this 6-digit PIN";
		pinDisplayWrap.hidden = false;
		pinDisplay.textContent = formatPin(pin);
		copyPinBtn.hidden = false;
		copyLinkBtn.hidden = false;
	} else {
		waitingHeading.textContent = `Joining Lobby ${formatPin(pin)}`;
		pinDisplayWrap.hidden = true;
		copyPinBtn.hidden = true;
		copyLinkBtn.hidden = true;
	}
}

function openLobbyModal() {
	onlineHud.hidden = true;
	if (pauseDialog.open) pauseDialog.close();
	if (gameoverDialog.open) gameoverDialog.close();
	if (!lobbyDialog.open) lobbyDialog.showModal();
}

function closeMatchModals() {
	if (lobbyDialog.open) lobbyDialog.close();
	if (pauseDialog.open) pauseDialog.close();
	if (gameoverDialog.open) gameoverDialog.close();
}

function showErrorPopup(msg, focusPin = false) {
	pinFocusAfterError = focusPin;
	errorMessage.textContent = msg;
	if (!errorDialog.open) {
		errorDialog.showModal();
	}
	errorOkBtn.focus();
}

function validatePin() {
	const raw = pinInput.value.trim();
	const valid = /^\d{6}$/.test(raw);
	if (!valid) {
		const msg = raw.length === 0
			? "Please enter a 6-digit lobby PIN."
			: "Lobby PIN must be exactly 6 digits (0-9).";
		pinInput.setCustomValidity(msg);
		pinInput.setAttribute("aria-invalid", "true");
		return msg;
	}
	pinInput.setCustomValidity("");
	pinInput.removeAttribute("aria-invalid");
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
	if (pinFocusAfterError && lobbyDialog.open && !homeView.hidden) {
		pinFocusAfterError = false;
		pinInput.focus();
	}
});

pinInput.addEventListener("input", () => {
	const cleaned = pinInput.value.replace(/\D+/g, "").slice(0, 6);
	if (pinInput.value !== cleaned) {
		pinInput.value = cleaned;
	}
	pinInput.setCustomValidity("");
	pinInput.removeAttribute("aria-invalid");
});

createRoomBtn.addEventListener("click", () => {
	const pin = brOnline.createLobby();
	showWaitingView("host", pin);
	lobbyStatus.textContent = "Connecting to signaling relay...";
});

joinForm.addEventListener("submit", (e) => {
	e.preventDefault();
	if (e.isComposing) return;
	const err = validatePin();
	if (err) {
		showErrorPopup(err, true);
		return;
	}
	const pin = pinInput.value.trim();
	joinRoomBtn.disabled = true;
	showWaitingView("guest", pin);
	lobbyStatus.textContent = "Looking up host...";
	brOnline.joinLobby(pin);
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

backLobbyBtn.addEventListener("click", () => {
	brOnline.leaveLobbyOrMatch();
	showHomeView();
	openLobbyModal();
});

const uiBridge = {
	setStatus(msg) {
		lobbyStatus.textContent = msg;
	},
	showError(msg) {
		showHomeView();
		openLobbyModal();
		showErrorPopup(msg, true);
	},
	onPaired(role, pin) {
		lobbyStatus.textContent = role === "host"
			? "Opponent connected! Starting match..."
			: `Connected to ${formatPin(pin)}! Starting match...`;
	},
	enterMatch(role, pin) {
		closeMatchModals();
		rematchBtn.disabled = false;
		gameoverStatus.textContent = "";
		hudPin.textContent = `PIN ${formatPin(pin)}`;
		hudRole.textContent = role === "host" ? "You: Right Team" : "You: Left Team";
		hudRole.className = role === "host" ? "hud-pill team-right" : "hud-pill team-left";
		onlineHud.hidden = false;
	},
	updateHud(rttMs, fps) {
		hudNet.textContent = `${rttMs || 0} ms · ${fps || 60} FPS`;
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
	showGameOver(winner, p1Score, p2Score, role) {
		onlineHud.hidden = true;
		if (pauseDialog.open) pauseDialog.close();
		const youWon =
			(role === "host" && winner === 1) ||
			(role === "guest" && winner === 2);
		gameoverTitle.textContent = youWon ? "You Win" : "You Lose";
		gameoverScore.textContent = `Left ${p2Score} — ${p1Score} Right`;
		gameoverStatus.textContent = "";
		rematchBtn.disabled = false;
		if (!gameoverDialog.open) gameoverDialog.showModal();
	},
	setGameOverStatus(msg) {
		gameoverStatus.textContent = msg;
	},
	onDisconnected(reason) {
		showHomeView();
		openLobbyModal();
		showErrorPopup(reason || "Connection lost.", false);
	}
};

brOnline.registerUI(uiBridge);

if (fairModeCheckbox) {
	brOnline.setFairMode(fairModeCheckbox.checked);
	fairModeCheckbox.addEventListener("change", () => {
		brOnline.setFairMode(fairModeCheckbox.checked);
	});
}

const params = new URLSearchParams(window.location.search);
const urlPin = (params.get("pin") || "").replace(/\D+/g, "").slice(0, 6);
if (urlPin.length === 6) {
	pinInput.value = urlPin;
}

showHomeView();
openLobbyModal();
if (urlPin.length === 6) {
	joinRoomBtn.focus();
}
