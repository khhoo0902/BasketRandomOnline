


const scriptsInEvents = {

	async Introevent_Event2_Act1(runtime, localVars)
	{
		if (typeof initSDK === "function") initSDK();
	},

	async Rhm_ads_Event1_Act1(runtime, localVars)
	{
		if (typeof CallInterstitialAds === "function") CallInterstitialAds();
	},

	async Rhm_ads_Event2_Act1(runtime, localVars)
	{
		if (typeof CallRewardedAds === "function") CallRewardedAds();
	}

};

self.C3.ScriptsInEvents = scriptsInEvents;

