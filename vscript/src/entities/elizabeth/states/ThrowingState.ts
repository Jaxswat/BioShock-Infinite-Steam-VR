import {LizState, LizStateName} from "./LizState";
import Elizabeth from "../Elizabeth";
import {getClipByName, getSpeechClip, LizSpeechSentiment, LizSpeechTag} from "../lizSpeech";
import {sqrMagnitude} from "../../../utils/Math";
import { LizObjectCaughtEvent, LizPlayerReadyEvent } from "../../../events/BioshockEvents";
import {LizStateManager} from "./LizStateManager";
import Timer from "../../../utils/Timer";
import { LookBehavior } from "../components/LookAtComponent";
import { LizEmotionalState } from "../components/EmotionComponent";
import { LizPoint } from "../lizPoints";

enum ThrowingStateName {
	Fetching = 'fetching',
	Waiting = 'waiting',
	Throwing = 'throwing',
	Catching = 'catching',
	Canceled = 'canceled'
}

class ThrowBaseState extends LizState {
	private parentState: ThrowingState;

	protected constructor(stateName: ThrowingStateName, parentState: ThrowingState, liz: Elizabeth) {
		super(stateName, liz);
		this.parentState = parentState;
	}

	protected cancelThrow() {
		this.parentState.cancelThrow();
	}

	protected finishQuietly() {
		this.parentState.finishQuietly();
	}

	protected getCoin(): LizPoint | null {
		return this.parentState.getCoin();
	}

	protected getThrowObject(): CBaseEntity | null {
		return this.parentState.getThrowObject();
	}

	protected getThrowObjectEntID(): number {
		return this.parentState.getThrowObjectEntID();
	}

	protected setThrowObject(throwObject: CBaseEntity | null) {
		this.parentState.setThrowObject(throwObject);
	}

	protected setThrowObjectEntID(throwObjectEntID: number) { 
		this.parentState.setThrowObjectEntID(throwObjectEntID);
	}

	protected getThrownObject(): CBaseEntity | null {
		return this.parentState.getThrownObject();
	}

	protected setThrownObject(thrownObject: CBaseEntity | null) {
		this.parentState.setThrownObject(thrownObject);
	}
}

/**
 * Walks over to a coin lying around, has a look at it, and picks it up
 */
class ThrowFetchingState extends ThrowBaseState {
	private moveTimer: Timer;
	private pickupTimer: Timer;
	private hasArrived: boolean;
	private pickedUp: boolean;

	private readonly pickupDelaySeconds = 0.8;

	public constructor(parentState: ThrowingState, liz: Elizabeth) {
		super(ThrowingStateName.Fetching, parentState, liz);
		this.moveTimer = new Timer(12);
		this.pickupTimer = new Timer(this.pickupDelaySeconds);
		this.hasArrived = false;
		this.pickedUp = false;
	}

	public enter(): void {
		this.hasArrived = false;
		this.pickedUp = false;

		const coin = this.getCoin()!;
		const spot = this.liz.getPoints().getVisitSpot(coin, this.liz.getPosition());
		if (spot === null || !this.liz.getMove().moveTo(spot)) {
			this.finishQuietly();
			return;
		}

		this.moveTimer.reset();
	}

	public update(delta: number): void {
		if (this.pickedUp) {
			return;
		}

		const coin = this.getCoin()!;
		const points = this.liz.getPoints();
		if (!points.isValid(coin)) {
			this.finishQuietly();
			return;
		}

		if (points.isHeld(coin)) {
			this.playerFoundIt();
			return;
		}

		if (!this.hasArrived) {
			this.moveTimer.tick(delta);
			if (this.moveTimer.isDone()) {
				this.liz.getMove().stop();
				this.finishQuietly();
			} else if (this.liz.getMove().isAtTarget()) {
				this.arrive(coin);
			}
			return;
		}

		this.pickupTimer.tick(delta);
		if (this.pickupTimer.isDone()) {
			this.pickUp(coin);
		}
	}

	private arrive(coin: LizPoint) {
		this.hasArrived = true;
		this.pickupTimer.reset();

		const move = this.liz.getMove();
		move.stop();
		move.faceTowards(this.liz.getPoints().getPosition(coin));
		this.liz.getLookAt().setTargetEntity(coin.entity, LookBehavior.TRACKING);
	}

	private pickUp(coin: LizPoint) {
		const entity = coin.entity;
		entity.SetParent(this.liz.getEntity(), "toss");
		entity.SetLocalOrigin(Vector(0, 0, 0));
		entity.SetLocalAngles(0, 90, 0);
		this.setThrowObject(entity);
		this.pickedUp = true;
	}

	/**
	 * The player grabbed it before she got there
	 */
	private playerFoundIt() {
		this.liz.getMove().stop();

		const speech = this.liz.getSpeech();
		if (!speech.isSpeaking()) {
			const clip = getSpeechClip(LizSpeechTag.PlayerFoundMoney, null, null);
			if (clip !== null) {
				speech.queueClip(clip);
			}
		}

		this.liz.getEmotion().setMood(0.8, 3);
		const hmd = this.liz.getPlayer().GetHMDAvatar();
		if (hmd !== null) {
			this.liz.getLookAt().setTargetEntity(hmd, LookBehavior.TRACKING);
		}
		this.finishQuietly();
	}

	public isCompleted(): boolean {
		return this.pickedUp;
	}
}


class ThrowWaitingState extends ThrowBaseState {
	private throwTimeoutTime: number;
	private throwReady: boolean;
	private nudged: boolean;
	private hintDelay: number;

	// How long to wait before throwing
	private readonly throwTimeoutSeconds: number = 5;
	// Longer when the double click picture is up, so there's time to read it
	private readonly hintTimeoutSeconds: number = 9;
	// A gentle buzz shortly after she holds the coin out, so the player knows she's waiting on them
	private readonly nudgeDelaySeconds: number = 1;

	public constructor(parentState: ThrowingState, liz: Elizabeth) {
		super(ThrowingStateName.Waiting, parentState, liz);
		this.throwTimeoutTime = 0;
		this.throwReady = false;
		this.nudged = false;
		this.hintDelay = -1;
	}

	public enter(): void {
		this.throwTimeoutTime = 0;
		this.throwReady = false;
		this.nudged = false;
		this.hintDelay = this.liz.getClickHint().startCoinThrow();

		this.liz.setSequence("standing_idle");
		if (this.getThrowObject() === null) {
			this.spawnCoin();
		}

		if (!this.liz.getSpeech().isSpeaking()) {
			const clip = getSpeechClip(LizSpeechTag.FoundMoney, null, null);
			if (clip !== null) {
				this.liz.getSpeech().queueClip(clip);
			}
		}

		this.liz.facePlayer();
		this.liz.getLookAt().setTargetEntity(this.liz.getPlayer().GetHMDAvatar(), LookBehavior.TRACKING);
		this.liz.getEmotion().setEmotionalState(LizEmotionalState.FOCUSED, this.throwTimeoutSeconds);
	}

	public exit(): void {
		this.liz.getClickHint().hide();
	}

	public update(delta: number): void {
		this.throwTimeoutTime += delta;

		const hint = this.liz.getClickHint();
		if (this.throwTimeoutTime > (hint.isVisible() ? this.hintTimeoutSeconds : this.throwTimeoutSeconds)) {
			hint.recordMiss();
			this.cancelThrow();
			return;
		}

		if (this.hintDelay >= 0 && !hint.isVisible() && this.throwTimeoutTime > this.hintDelay) {
			hint.show(this.hintTimeoutSeconds);
		}

		if (!this.nudged && this.throwTimeoutTime > this.nudgeDelaySeconds) {
			this.nudged = true;
			this.liz.pulsePlayerHands(0);
		}

		// If the player somehow snatches it out of her hand early
		if (GetHandHoldingEntity(this.getThrowObject()!) !== null) {
			this.cancelThrow();
		}
	}

	public isCompleted(): boolean {
		return this.throwReady;
	}

	private spawnCoin() {
		const entity = this.liz.getEntity();
		const rightGripAttachment = entity.ScriptLookupAttachment("toss");
		const coinPos = entity.GetAttachmentOrigin( rightGripAttachment );


		const coinSpawnInfo: EntitySpawnInfo & any = {
			model: "models/silver_eagle/silver_eagle.vmdl",
			origin: coinPos,
			angles: QAngle(0, 90, 0),
			Collisions: "Solid",
			vscripts: "entity_scripts/tossedCoin",
		};

		const throwObject = SpawnEntityFromTableSynchronous( "prop_destinations_physics", coinSpawnInfo );
		throwObject.SetParent(entity, "toss");
		this.setThrowObject(throwObject);
		this.liz.getCoins().track(throwObject, null);
	}

	public onPlayerReady(event: LizPlayerReadyEvent) {
		if (event.userID !== this.liz.getPlayer().GetUserID()) {
			return;
		}

		this.throwReady = this.liz.isPlayerLooking();
		if (this.throwReady) {
			this.liz.getClickHint().recordSuccess();
		}
	}
}

class ThrowThrowingState extends ThrowBaseState {
	// How long the throw has been active
	private throwTime: number;
	private throwReleased: boolean;
	// How far into the animation to release the object
	private readonly throwReleaseTime: number = 0.3;
	// Let go anyway if the animation never gets there
	private readonly maxThrowSeconds: number = 2;

	public constructor(parentState: ThrowingState, liz: Elizabeth) {
		super(ThrowingStateName.Throwing, parentState, liz);
		this.throwTime = 0;
		this.throwReleased = false;
	}

	public enter(): void {
		this.throwTime = 0;
		this.throwReleased = false;
		this.liz.setSequence("standing_toss", true);

		this.liz.facePlayer(true);
	}

	public update(delta: number): void {
		this.throwTime += delta;

		if (this.throwReleased) {
			return;
		}

		// If the player somehow snatches it out of her hand early
		if (GetHandHoldingEntity(this.getThrowObject()!) !== null) {
			this.cancelThrow();
			return;
		}

		if (this.liz.getEntity().GetCycle() > this.throwReleaseTime || this.throwTime > this.maxThrowSeconds) {
			this.throwReleased = true;
			this.throwAtPlayer();
		}
	}

	public isCompleted(): boolean {
		return this.throwReleased;
	}

	private throwAtPlayer() {
		const throwObject = this.getThrowObject()!;
		const player = this.liz.getPlayer();
		const hmd = player.GetHMDAvatar();
		const playerPos = hmd !== null ? hmd.GetAbsOrigin() : addVector(player.GetAbsOrigin(), Vector(0, 0, 48));
		const playerDirection = subVector(playerPos, throwObject.GetAbsOrigin());
		this.liz.getLookAt().setTargetEntity(throwObject, LookBehavior.TRACKING);
		this.liz.getEmotion().setEmotionalState(LizEmotionalState.FOCUSED);

		const velocity = this.getTossVelocity(playerDirection);
		const throwAngles = VectorToAngles(playerDirection.Normalized());
		const throwObjectEntID = Math.round(Math.random() * 10000);
		this.setThrowObjectEntID(throwObjectEntID);
		throwObject.Attribute_SetIntValue("liz_ent_id", throwObjectEntID);
		throwObject.SetParent(null, "");
		throwObject.SetAngles(throwAngles.x, throwAngles.y, throwAngles.z);
		throwObject.ApplyAbsVelocityImpulse(velocity);
		throwObject.ApplyLocalAngularVelocityImpulse(Vector(Math.random() * 100, 1000, Math.random() * 100));
		this.setThrowObject(null);
		this.setThrownObject(throwObject);
		this.liz.getCoins().track(throwObject, this.getCoin());
		EmitSoundOnClient("coin_toss", player);
		this.liz.pulsePlayerHands(0);

		if (!this.liz.getSpeech().isSpeaking() && RandomFloat(0, 1) < 0.5) {
			const clip = getSpeechClip(LizSpeechTag.Toss, null, null);
			if (clip !== null) {
				this.liz.getSpeech().queueClip(clip);
			}
		}
	}

	/**
	 * Bruh
	 * https://gamedev.stackexchange.com/a/114547
	 */
	private getTossVelocity(playerDirection: Vector): Vector {
		const playerDistance = playerDirection.Length2D();
		const speed = Lerp(playerDistance / 360, 50, 400);
		const gravity = Convars.GetFloat("sv_gravity");

		const vGravity = Vector(0, 0, -gravity);
		const gSquared = sqrMagnitude(vGravity);

		const b = speed * speed + playerDirection.Dot(vGravity);
		const discriminant = b * b - gSquared * sqrMagnitude(playerDirection);
		const discRoot = Math.sqrt(Math.max(discriminant, 0));

		let hitPath: number;
		if (playerDistance < 72) {
			// when under ~6 feet, do a gentle toss
			// Most direct shot with the given max speed, shortest duration
			hitPath = Math.sqrt(Math.sqrt(sqrMagnitude(playerDirection) * 4 / gSquared));
		} else {
			// world series
			// Lowest-speed arc available, optimal duration
			hitPath = Math.sqrt((b - discRoot) * 2 / gSquared);
		}

		// Convert from time-to-hit to a launch velocity
		return subVector(divVector(playerDirection, hitPath as Vector), (mulVector(vGravity, hitPath / 2 as Vector)));
	}
}

class ThrowCatchingState extends ThrowBaseState {
	private catchCompleted: boolean;
	private catchWaitTime: number;

	// How long to wait before laughing at you for failing to catch it
	private readonly catchMockTimeoutSeconds: number = 3;
	// How long to wait for player to catch it
	private readonly catchTimeoutSeconds: number = 5;

	public constructor(parentState: ThrowingState, liz: Elizabeth) {
		super(ThrowingStateName.Catching, parentState, liz);
		this.catchCompleted = false;
		this.catchWaitTime = 0;
	}

	public enter(): void {
		this.catchCompleted = false;
		this.catchWaitTime = 0;
	}

	public update(delta: number): void {
		const entity = this.liz.getEntity();
		if (this.liz.getSequence() === "standing_toss" && entity.IsSequenceFinished()) {
			this.liz.setSequence("standing_idle");
		}

		if (this.catchCompleted) {
			return;
		}

		// Map coins don't run the tossed coin script, so watch for a hand grabbing it directly
		const thrownObject = this.getThrownObject();
		if (thrownObject !== null && IsValidEntity(thrownObject) && GetHandHoldingEntity(thrownObject) !== null) {
			this.caught();
			return;
		}

		this.catchWaitTime += delta;
		if (this.catchWaitTime > this.catchTimeoutSeconds) {
			this.cancelThrow();
		}
	}

	public onObjectCaught(event: LizObjectCaughtEvent) {
		const entID = event.entID;
		if (this.catchCompleted || entID === -1 || entID !== this.getThrowObjectEntID()) {
			return;
		}

		this.caught();
	}

	private caught() {
		if (this.catchWaitTime > this.catchMockTimeoutSeconds) {
			const clip = getClipByName("liz_clip_chirps_well_the_mans_got_an_ego");
			if (clip !== null) {
				this.liz.getSpeech().queueClip(clip);
			}
		} else {
			EmitSoundOnClient("coin_catch", this.liz.getPlayer());

			const clip = getSpeechClip(LizSpeechTag.CatchMoney, null, null);
			if (clip !== null) {
				this.liz.getSpeech().queueClip(clip);
			}
			this.liz.getEmotion().setMood(0.95, 5);
		}

		const thrownObject = this.getThrownObject();
		const hand = thrownObject !== null && IsValidEntity(thrownObject) ? GetHandHoldingEntity(thrownObject) : null;
		if (hand !== null) {
			hand.FireHapticPulse(1);
		} else {
			this.liz.pulsePlayerHands(1);
		}

		this.catchCompleted = true;
	}

	public isCompleted(): boolean {
		return this.catchCompleted;
	}
}

class ThrowCanceledState extends ThrowBaseState {
	private waitTimer: Timer;

	public constructor(parentState: ThrowingState, liz: Elizabeth) {
		super(ThrowingStateName.Canceled, parentState, liz);
		this.waitTimer = new Timer(2);
	}

	public enter() {
		this.waitTimer.reset();

		// Drop the object if it's still in her hand
		const throwObject = this.getThrowObject();
		if (throwObject !== null) {
			throwObject.SetParent(null, "");
			this.liz.getCoins().track(throwObject, this.getCoin());
			this.setThrowObject(null);
			this.setThrowObjectEntID(-1);
		}

		// You stole the object before she could throw it, or failed to catch it
		const clip = getSpeechClip(LizSpeechTag.Oh, LizSpeechSentiment.Dislike, null);
		if (clip !== null) {
			this.liz.getSpeech().playClip(clip);
		}

		this.liz.getEmotion().setEmotionalState(LizEmotionalState.TIRED, 5);
	}

	public update(delta: number) {
		this.waitTimer.tick(delta);
	}

	public isCompleted(): boolean {
		return this.waitTimer.isDone();
	}
}

export default class ThrowingState extends LizState {
	private throwObject: CBaseEntity | null;
	private throwObjectEntID: number;
	private thrownObject: CBaseEntity | null;
	private coin: LizPoint | null;
	private throwCanceled: boolean;
	private throwCompleted: boolean;
	private finishedQuietly: boolean;

	private throwStateManager: LizStateManager;

	constructor(liz: Elizabeth) {
		super(LizStateName.Throwing, liz);
		this.throwObject = null;
		this.throwObjectEntID = -1;
		this.thrownObject = null;
		this.coin = null;
		this.throwCanceled = false;
		this.throwCompleted = false;
		this.finishedQuietly = false;

		this.throwStateManager = new LizStateManager("ThrowingState");
		this.throwStateManager.addState(new ThrowFetchingState(this, liz));
		this.throwStateManager.addState(new ThrowWaitingState(this, liz));
		this.throwStateManager.addState(new ThrowThrowingState(this, liz));
		this.throwStateManager.addState(new ThrowCatchingState(this, liz));
		this.throwStateManager.addState(new ThrowCanceledState(this, liz));
	}

	public enter(): void {
		this.throwObject = null;
		this.throwObjectEntID = -1;
		this.thrownObject = null;
		this.throwCanceled = false;
		this.throwCompleted = false;
		this.finishedQuietly = false;

		this.throwStateManager.begin(this.coin !== null ? ThrowingStateName.Fetching : ThrowingStateName.Waiting);
	}

	public exit(): void {
		this.throwStateManager.end();
		this.liz.getClickHint().hide();

		// Possible early exit, drop it like it's hot
		if (this.throwObject !== null) {
			this.throwObject.SetParent(null, "");
			this.liz.getCoins().track(this.throwObject, this.coin);
			this.throwObject = null;
			this.throwObjectEntID = -1;
		}

		this.coin = null;
	}

	/**
	 * Fetch this coin from the world instead of pulling one out of her pocket
	 */
	public setCoin(coin: LizPoint | null) {
		this.coin = coin;
	}

	public getCoin(): LizPoint | null {
		return this.coin;
	}

	/**
	 * Ends the whole thing without the disappointed "oh"
	 */
	public finishQuietly() {
		this.throwCompleted = true;
		this.finishedQuietly = true;
	}

	/**
	 * False if it ended before she got to throw anything, like the coin being out of reach
	 */
	public didThrow(): boolean {
		return !this.finishedQuietly;
	}

	/**
	 * True while the coin she threw hasn't been registered as caught or missed yet
	 */
	public isWaitingForCatch(entity: CBaseEntity): boolean {
		return entity === this.thrownObject && !this.throwCompleted && !this.throwCanceled;
	}

	public update(delta: number): void {
		if (this.throwCompleted) {
			return;
		}

		const state = this.throwStateManager.getCurrentState()!;
		const stateName = state.getStateName();
		const stateCompleted = state.isCompleted();

		if (this.throwCanceled) {
			if (stateName !== ThrowingStateName.Canceled) {
				this.throwStateManager.setState(ThrowingStateName.Canceled);
			} else if (stateCompleted) {
				this.throwCompleted = true;
			}
		} else if (stateName === ThrowingStateName.Fetching && stateCompleted) {
			this.throwStateManager.setState(ThrowingStateName.Waiting);
		} else if (stateName === ThrowingStateName.Waiting && stateCompleted) {
			this.throwStateManager.setState(ThrowingStateName.Throwing);
		} else if (stateName === ThrowingStateName.Throwing && stateCompleted) {
			this.throwStateManager.setState(ThrowingStateName.Catching);
		} else if (stateName === ThrowingStateName.Catching && stateCompleted) {
			this.throwCompleted = true;
		}

		this.throwStateManager.update(delta);
	}

	public isCompleted(): boolean {
		return this.throwCompleted;
	}

	public getComfortDistance(): number {
		// Going to get a coin can be dropped if the player wanders off, but once it's in her hand she's committed
		return this.throwStateManager.isCurrentState(ThrowingStateName.Fetching) ? 550 : Infinity;
	}

	public allowsReactions(): boolean {
		return false;
	}

	public getThrownObject(): CBaseEntity | null {
		return this.thrownObject;
	}

	public setThrownObject(thrownObject: CBaseEntity | null) {
		this.thrownObject = thrownObject;
	}

	public cancelThrow() {
		this.throwCanceled = true;
	}

	public onPlayerReady(event: LizPlayerReadyEvent) {
		this.throwStateManager.onPlayerReady(event);
	}

	public onObjectCaught(event: LizObjectCaughtEvent) {
		this.throwStateManager.onObjectCaught(event);
	}

	public getThrowObject(): CBaseEntity | null {
		return this.throwObject;
	}

	public setThrowObject(throwObject: CBaseEntity | null) {
		this.throwObject = throwObject;
	}

	public getThrowObjectEntID(): number {
		return this.throwObjectEntID;
	}

	public setThrowObjectEntID(throwObjectEntID: number) {
		this.throwObjectEntID = throwObjectEntID;
	}
}
