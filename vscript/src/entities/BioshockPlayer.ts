import {PlayerConnectEvent} from "../utils/DefaultEvents";
import Timer from "../utils/Timer";
import BioshockEntity from "./BioshockEntity";
import BioshockEventManager from "../events/BioshockEventManager";
import { BioshockEvent, LizPlayerReadyEvent } from "../events/BioshockEvents";

export default class BioshockPlayer extends BioshockEntity {
	private connectEvent: PlayerConnectEvent;
	private steamID: number;
	private name: string;
	private userID: number;

	private lizReadyTimer: Timer;
	private lizReadyClicks: number;

	public constructor(connectEvent: PlayerConnectEvent) {
		super(null as any as CBasePlayer);

		this.connectEvent = connectEvent;
		this.steamID = this.connectEvent.xuid;
		this.name = this.connectEvent.name;
		this.userID = this.connectEvent.userid

		this.lizReadyTimer = new Timer(0.6);
		this.lizReadyClicks = 0;
	}

	public getConnectEvent(): PlayerConnectEvent {
		return this.connectEvent;
	}

	public getSteamID(): number {
		return this.steamID;
	}

	public getName(): string {
		return this.name;
	}

	public getUserID(): number {
		return this.userID;
	}

	public getEntity(): CBasePlayer {
		return this.entity as CBasePlayer;
	}

	public setEntity(entity: CBasePlayer) {
		this.entity = entity;
	}

	/**
	 * Returns true if onConnect has been called and a matching
	 * player entity has been found.
	 */
	public hasConnected(): boolean {
		return this.entity !== null;
	}

	/**
	 * Called when the player is added to the map and ready to use
	 */
	public onConnect() {
		print("Bioshock player connected", this.name, this.steamID, this.userID);
	}

	/**
	 * Called when the player is removed from the map
	 */
	public onDisconnect() {
		print("Bioshock player disconnected", this.name, this.steamID, this.userID);
	}

	private lastPress = false;

	// Double clicks only count with a hand raised a little or pointed above the horizon,
	// so grabbing things off a table doesn't set Liz off
	private readonly requireRaisedHand = true;
	private readonly raisedHandBelowEyes = 24;
	private readonly pointingUpMinZ = 0.1;

	/**
	 * Called every update. Entity will always be set before this is called.
	 */
	/**
	 * Either hand counts, since hand IDs don't reliably match the button IDs across controllers
	 */
	private isHandRaised(): boolean {
		const hmd = this.getEntity().GetHMDAvatar();
		if (!this.requireRaisedHand || hmd === null) {
			return true;
		}

		const eyesZ = hmd.GetAbsOrigin().z;
		for (let i = 0; i < 2; i++) {
			const hand = hmd.GetVRHand(i);
			if (hand === null) {
				continue;
			}

			if (hand.GetAbsOrigin().z > eyesZ - this.raisedHandBelowEyes || hand.GetForwardVector().z > this.pointingUpMinZ) {
				return true;
			}
		}

		return false;
	}

	public update(delta: number): void {
		const entity = this.getEntity();
		const currentPress = entity.IsVRControllerButtonPressed(IN_USE_HAND0) || entity.IsVRControllerButtonPressed(IN_USE_HAND1);
		if (currentPress !== this.lastPress && currentPress && this.isHandRaised()) {
			// The double click window starts on the first click
			if (this.lizReadyClicks === 0) {
				this.lizReadyTimer.reset();
			}
			this.lizReadyClicks++;
			if (this.lizReadyClicks == 2) {
				BioshockEventManager.emit<LizPlayerReadyEvent>(BioshockEvent.LizPlayerReady, { userID: this.getUserID() });
				this.lizReadyClicks = 0;
			}
		}
		this.lastPress = currentPress;

		if (this.lizReadyClicks > 0) {
			this.lizReadyTimer.tick(delta);
			if (this.lizReadyTimer.isDone()) {
				this.lizReadyClicks = 0;
			}
		}
	}
}
