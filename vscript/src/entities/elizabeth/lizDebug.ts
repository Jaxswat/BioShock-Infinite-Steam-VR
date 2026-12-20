declare const _G: any;

/**
 * Switches for testing Liz behaviors in isolation. Edit and rebuild.
 *
 * If the console's `script` command works, the same things can be changed live:
 *   script liz_log(true)
 *   script liz_only("curious,wander")      -- empty string allows everything
 *   script liz_follow(false)
 *   script liz_state("choreo")
 *   script liz_points()
 *   script liz_reset_points()
 *   script liz_activation("lean")
 *   script liz_look_calibration(true)
 */
const config = {
	// Print every decision she makes
	log: false,
	// Allow following and teleporting to the player
	follow: true,
	// Only allow these states (idle is always allowed). Empty allows everything.
	only: [] as string[],
	// What looking at her and double clicking does. "" is normal, "lean" forces the nearest lean point.
	activation: "",
	// Head locked, eyes only, staring straight at the middle of your headset. For tuning the eye gains in LookAtComponent.
	lookCalibration: false,
	// Keep the double click picture above her head all the time
	clickHint: false,
};

export abstract class LizDebug {
	public static isFollowEnabled(): boolean {
		return config.follow;
	}

	public static isClickHintForced(): boolean {
		return config.clickHint;
	}

	public static isLookCalibration(): boolean {
		return config.lookCalibration;
	}

	public static getActivationMode(): string {
		return config.activation;
	}

	public static isStateAllowed(stateName: string): boolean {
		return config.only.length === 0 || config.only.indexOf(stateName) >= 0;
	}

	public static log(...messages: any[]) {
		if (config.log) {
			print("[Liz]", ...messages);
		}
	}

	/**
	 * Exposes the switches as globals for the console's script command
	 */
	public static registerGlobals(commands: { [name: string]: (this: void, ...args: any[]) => void }) {
		_G.liz_log = (enabled: boolean) => { config.log = enabled; };
		_G.liz_follow = (enabled: boolean) => { config.follow = enabled; };
		_G.liz_activation = (mode: string) => { config.activation = mode; };
		_G.liz_look_calibration = (enabled: boolean) => { config.lookCalibration = enabled; };
		_G.liz_only = (states: string) => {
			config.only = states === "" ? [] : states.split(",").map(s => s.trim());
		};

		for (const name in commands) {
			_G[name] = commands[name];
		}
	}
}
