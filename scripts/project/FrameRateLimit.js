runOnStartup(async runtime =>
{
	runtime.addEventListener("beforeprojectstart", () => OnBeforeProjectStart(runtime));
});

async function OnBeforeProjectStart(runtime)
{
	runtime.globalVars.ScnRefreshRate = 120;
	runtime.globalVars.menu = 1;
	runtime.globalVars.CPU = 0;

	window.__c3PublicRuntime = runtime;
	if (window.__BROnline)
	{
		window.__BROnline.attachRuntime(runtime);
	}

	const gameLayout = runtime.getLayout("game");
	if (gameLayout)
	{
		gameLayout.addEventListener("beforelayoutstart", () => {
			runtime.globalVars.ScnRefreshRate = 120;
			runtime.globalVars.menu = 1;
			runtime.globalVars.CPU = 0;
			if (window.__BROnline) window.__BROnline.onBeforeLayoutStart(runtime);
		});
		gameLayout.addEventListener("afterlayoutstart", () => {
			if (window.__BROnline) window.__BROnline.onAfterLayoutStart(runtime);
		});
	}

	runtime.addEventListener("tick", () => {
		if (window.__BROnline) window.__BROnline.onTick(runtime);
	});
}
