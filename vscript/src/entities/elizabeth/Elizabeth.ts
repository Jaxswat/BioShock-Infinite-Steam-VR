import IdleState from "./states/IdleState";
import ThrowingState from "./states/ThrowingState";
import {LizState, LizStateName} from "./states/LizState";
import {LizStateManager} from "./states/LizStateManager";
import LookAtComponent from "./components/LookAtComponent";
import EmotionComponent from "./components/EmotionComponent";
import FloorSnapComponent from "./components/FloorSnapComponent";
import SpeechComponent from "./components/SpeechComponent";
import BioshockEntity from "../BioshockEntity";
import AbandonComponent from "./components/AbandonComponent";
import PlayerLookingComponent from "./components/PlayerLookingComponent";
import MoveComponent from "./components/MoveComponent";
import PlayerIdleComponent from "./components/PlayerIdleComponent";
import AttentionComponent from "./components/AttentionComponent";
import CoinComponent from "./components/CoinComponent";
import ClickHintComponent from "./components/ClickHintComponent";
import FollowingState from "./states/FollowingState";
import ChoreoState from "./states/ChoreoState";
import BioshockEventManager from "../../events/BioshockEventManager";
import { BioshockEvent, LizGunPointEvent, LizObjectCaughtEvent, LizPlayerReadyEvent } from "../../events/BioshockEvents";
import LizEventHandler from "./lizEvents";
import AvoidGunState from "./states/AvoidGunState";
import CuriousState from "./states/CuriousState";
import WanderState from "./states/WanderState";
import TutorialState from "./states/TutorialState";
import { LizChoreoPoint, LizInterestPoint, LizPoints } from "./lizPoints";
import { LizTagClass, LizVisitMode } from "./lizEnums";
import { LizDebug } from "./lizDebug";
import { findPath } from "../../navigation/PathFinding";
import { getClipByName, getSpeechClip, LizSpeechTag } from "./lizSpeech";
import { LineTrace } from "../../utils/Trace";

require('./baked/lizSpeechClips'); // Register all liz speech clips

export default class Elizabeth extends BioshockEntity implements LizEventHandler {
	private sequence: string;

	private points: LizPoints;
	private lastCuriousTime: number;
	private lastWanderTime: number;
	private crowdedTime: number;
	private attentiveUntil: number;
	private lastActivationTime: number;

	private player: CBasePlayer;

	private headOffset: number;
	private eyesAttachment: number;

	private speech: SpeechComponent;
	private playerLooking: PlayerLookingComponent;
	private floorSnap: FloorSnapComponent;
	private lookAt: LookAtComponent;
	private emotion: EmotionComponent;
	private abandon: AbandonComponent;
	private move: MoveComponent;
	private playerIdle: PlayerIdleComponent;
	private attention: AttentionComponent;
	private coins: CoinComponent;
	private clickHint: ClickHintComponent;

	private stateManager: LizStateManager;
	private curiousState: CuriousState;
	private choreoState: ChoreoState;
	private wanderState: WanderState;
	private idleState: IdleState;
	private tutorialStarted: boolean;
	private throwingState: ThrowingState;

	// Source units are roughly inches
	private readonly followDistance = 350;
	private readonly curiousCooldownSeconds = 8;
	private readonly curiousChance = 0.75;
	// Under Curious's comfort distance, so she doesn't pick somewhere the player is already too far from
	private readonly curiousSearchDistance = 450;
	private readonly wanderCooldownSeconds = 10;
	private readonly wanderChance = 0.5;
	private readonly leanAfterIdleSeconds = 8;
	private readonly leanSearchDistance = 550;
	private readonly coinSearchDistance = 200;
	private readonly coinReach = 48;
	private readonly coinPointOutDistance = 400;
	private readonly unreachableCoinClips = ["liz_clip_chirps_maybe_you_should_get_that", "liz_clip_chirps_you_really_should_pick_that_up"];
	private readonly playerViewCos = 0.5;
	private readonly maxLeanWalk = 600;
	private readonly maxVisitWalk = 900;
	// Player inside personalSpace for crowdedSeconds makes her step back
	private readonly personalSpace = 28;
	private readonly crowdedSeconds = 0.6;
	private readonly stepAsideDistance = 60;
	// Attentive and quiet for this long after a throw
	private readonly afterThrowSeconds = 8;
	// After the player gets her attention she sticks close and pays attention to them for a while
	private readonly attentiveSeconds = 15;
	private readonly attentiveDistance = 90;
	private readonly activationDebounceSeconds = 1;

	public constructor(entity: CBaseAnimating) {
		super(entity);
		this.getEntity().Attribute_SetIntValue("is_liz", 1);

		this.headOffset = this.getEntity().GetAttachmentOrigin(this.getEntity().ScriptLookupAttachment("head")).z - this.getEntity().GetAbsOrigin().z;
		this.eyesAttachment = this.getEntity().ScriptLookupAttachment("eyes");

		this.sequence = "";

		this.points = new LizPoints();
		this.points.scan();
		this.lastCuriousTime = -1000;
		this.lastWanderTime = -1000;
		this.crowdedTime = 0;
		this.attentiveUntil = 0;
		this.lastActivationTime = -1000;

		this.player = Entities.GetLocalPlayer();

		this.speech = new SpeechComponent(this);
		this.playerLooking = new PlayerLookingComponent(this);
		this.floorSnap = new FloorSnapComponent(this, true);
		this.lookAt = new LookAtComponent(this);
		this.emotion = new EmotionComponent(this);
		this.abandon = new AbandonComponent(this);
		this.move = new MoveComponent(this);
		this.playerIdle = new PlayerIdleComponent(this);
		this.attention = new AttentionComponent(this);
		this.coins = new CoinComponent(this);
		this.clickHint = new ClickHintComponent(this);
		this.coins.trackMapCoins();

		this.components.add(this.speech);
		this.components.add(this.playerLooking);
		this.components.add(this.floorSnap);
		this.components.add(this.lookAt);
		this.components.add(this.emotion);
		this.components.add(this.abandon);
		this.components.add(this.move);
		this.components.add(this.playerIdle);
		this.components.add(this.attention);
		this.components.add(this.coins);
		this.components.add(this.clickHint);

		this.curiousState = new CuriousState(this);
		this.choreoState = new ChoreoState(this);

		this.stateManager = new LizStateManager("Elizabeth");
		this.idleState = new IdleState(this);
		this.tutorialStarted = false;
		this.stateManager.addState(this.idleState);
		this.stateManager.addState(new TutorialState(this));
		this.stateManager.addState(this.curiousState);
		this.throwingState = new ThrowingState(this);
		this.stateManager.addState(this.throwingState);
		this.stateManager.addState(new FollowingState(this));
		this.stateManager.addState(this.choreoState);
		this.stateManager.addState(new AvoidGunState(this));
		this.wanderState = new WanderState(this);
		this.stateManager.addState(this.wanderState);

		BioshockEventManager.on(BioshockEvent.LizPlayerReady, this.onPlayerReady, this);
		BioshockEventManager.on(BioshockEvent.LizObjectCaught, this.onObjectCaught, this);
		BioshockEventManager.on(BioshockEvent.LizGunPoint, this.onGunPoint, this);

		this.registerDebugCommands();

		print("Elizabeth spawned");
	}

	public update(delta: number) {
		if (this.player === null) {
			this.player = Entities.GetLocalPlayer();

			if (this.player === null) {
				return;
			} else {
				// Player found, begin Liz'ing
				this.stateManager.begin(LizStateName.Idle);
			}
		}

		this.components.update(delta);
		this.stateManager.update(delta);

		const state = this.stateManager.getCurrentState()!;
		if (this.shouldStartTutorial()) {
			this.tutorialStarted = true;
			this.setState(LizStateName.Tutorial);
		} else if (state.isCompleted()) {
			if (state.getStateName() === LizStateName.Throwing && this.throwingState.didThrow()) {
				this.afterThrow();
			} else {
				this.setState(this.chooseNextState());
			}
		} else if (LizDebug.isFollowEnabled() && this.getPlayerDistance() > this.getComfortDistance(state)) {
			LizDebug.log("player left while in", state.getStateName());
			this.setState(LizStateName.Following);
		} else if (this.isCrowded(state, delta)) {
			this.stepAside();
		}
	}

	/**
	 * Once per session, as soon as she's finished her first hello
	 */
	private shouldStartTutorial(): boolean {
		return !this.tutorialStarted
			&& this.stateManager.isCurrentState(LizStateName.Idle)
			&& this.idleState.hasGreeted()
			&& !this.speech.isSpeaking();
	}

	/**
	 * Right after the player gets her attention she sticks a lot closer, so walking off means "come with me"
	 */
	private getComfortDistance(state: LizState): number {
		const comfort = state.getComfortDistance();
		// Infinite stays infinite, otherwise Following would restart itself every tick
		if (this.isAttentive() && comfort !== Infinity) {
			return Math.min(comfort, this.attentiveDistance * 1.5);
		}

		return comfort;
	}

	/**
	 * Hang around for a bit after a throw instead of rushing off to the next thing
	 */
	private afterThrow() {
		this.attentiveUntil = Time() + this.afterThrowSeconds;
		this.setState(LizStateName.Idle);
		this.attention.quietFor(this.afterThrowSeconds);
	}

	private isCrowded(state: LizState, delta: number): boolean {
		const lizPos = this.getPosition();
		const playerFeet = this.getPlayerFeet();
		const flatDistance = Vector(playerFeet.x - lizPos.x, playerFeet.y - lizPos.y, 0).Length();
		if (!state.allowsGlances() || this.move.isMoving() || flatDistance > this.personalSpace) {
			this.crowdedTime = 0;
			return false;
		}

		this.crowdedTime += delta;
		return this.crowdedTime > this.crowdedSeconds;
	}

	/**
	 * The player is standing on top of her, so she steps back a little
	 */
	private stepAside() {
		this.crowdedTime = 0;

		const lizPos = this.getPosition();
		const away = subVector(lizPos, this.getPlayerFeet());
		away.z = 0;
		const direction = away.Length() > 1 ? away.Normalized() : mulVector(this.getEntity().GetForwardVector(), -1 as Vector);
		this.wanderState.setSpot(addVector(lizPos, mulVector(direction, this.stepAsideDistance as Vector)), RandomFloat(2, 3));
		this.setState(LizStateName.Wander);

		// Only a couple of bump lines exist, so a plain "oh" fills in half the time
		if (!this.speech.isSpeaking() && RandomFloat(0, 1) < 0.6) {
			let clip = RandomInt(0, 1) === 0 ? getSpeechClip(LizSpeechTag.PlayerBump, null, null) : null;
			if (clip === null) {
				clip = getSpeechClip(LizSpeechTag.Oh, 0.5, null);
			}
			if (clip !== null) {
				this.speech.queueClip(clip);
			}
		}
	}

	/**
	 * Goes to see a point right now if she's able to. Returns true if she's on her way.
	 */
	public requestVisit(point: LizInterestPoint): boolean {
		if (!this.canReact() || !LizDebug.isStateAllowed(LizStateName.Curious) || !this.points.isAvailable(point) || !this.points.isVisitable(point)) {
			return false;
		}

		const path = this.findVisitPath(point);
		if (path === null) {
			return false;
		}

		// Attentive comfort distance would pull her straight back to the player
		this.attentiveUntil = 0;
		this.lastCuriousTime = Time();
		this.curiousState.setPoint(point, path);
		this.setState(LizStateName.Curious);
		return true;
	}

	/**
	 * Path to the target if she can walk there without a long detour, and actually end up there
	 * rather than somewhere above or below it
	 */
	private findWalkablePath(target: Vector, maxLength: number): Vector[] | null {
		const path = findPath(this.getPosition(), target);
		if (path.length === 0) {
			return null;
		}

		const end = path[path.length - 1];
		if (Vector(end.x - target.x, end.y - target.y, 0).Length() > 48 || Math.abs(end.z - target.z) > 40) {
			return null;
		}

		let length = 0;
		for (let i = 0; i < path.length - 1; i++) {
			length += VectorDistance(path[i], path[i + 1]);
		}

		return length <= maxLength ? path : null;
	}

	private findVisitPath(point: LizInterestPoint): Vector[] | null {
		const spot = this.points.getVisitSpot(point, this.getPosition());
		return spot !== null ? this.findWalkablePath(spot, this.maxVisitWalk) : null;
	}

	public updatePose(delta: number) {
		// Nothing to look at or walk around until the player shows up
		if (this.player === null) {
			return;
		}

		this.components.updatePose(delta);
	}

	/**
	 * Picks what liz should do next, in order of priority.
	 */
	private chooseNextState(): LizStateName {
		const lizPos = this.getPosition();
		const playerPos = this.getPlayerFeet();

		const followDistance = this.isAttentive() ? this.attentiveDistance : this.followDistance;
		if (this.getPlayerDistance() > followDistance && LizDebug.isFollowEnabled() && LizDebug.isStateAllowed(LizStateName.Following)) {
			return LizStateName.Following;
		}

		if (this.isAttentive()) {
			return LizStateName.Idle;
		}

		if (LizDebug.isStateAllowed(LizStateName.Throwing)) {
			const eyes = this.getEyePosition();
			const coin = this.points.findNearest(LizTagClass.Money, lizPos, this.coinSearchDistance,
				p => !this.points.isHeld(p) && this.points.isReachable(p, this.coinReach) && this.points.canSee(p, eyes, this.getEntity()));
			if (coin !== null) {
				this.points.markUsed(coin);
				this.throwingState.setCoin(coin);
				return LizStateName.Throwing;
			}

			this.pointOutUnreachableCoin(eyes);
		}

		if (LizDebug.isStateAllowed(LizStateName.Choreo)) {
			const choreo = this.points.findNearest<LizChoreoPoint>(LizTagClass.Choreo, lizPos, 2000, p => !p.ambient && VectorDistance(p.position, lizPos) < p.activateDistance);
			if (choreo !== null) {
				this.choreoState.setPoint(choreo);
				return LizStateName.Choreo;
			}
		}

		if (LizDebug.isStateAllowed(LizStateName.Curious) && Time() - this.lastCuriousTime > this.curiousCooldownSeconds && RandomFloat(0, 1) < this.curiousChance) {
			const eyes = this.getEyePosition();
			const hmd = this.player.GetHMDAvatar();
			// Set by the last verify that ran, which is the one that passed
			let visitPath: Vector[] | null = null;
			const curious = this.points.pickRandom<LizInterestPoint>(LizTagClass.Interest, playerPos, this.curiousSearchDistance,
				p => this.points.isVisitable(p),
				p => {
					if (!this.points.canSee(p, eyes, this.getEntity()) && (hmd === null || !this.points.canSee(p, hmd.GetAbsOrigin(), this.player))) {
						return false;
					}
					visitPath = this.findVisitPath(p);
					return visitPath !== null;
				},
				p => this.isInPlayerView(this.points.getPosition(p)) ? 2 : 1);
			if (curious !== null) {
				this.lastCuriousTime = Time();
				this.curiousState.setPoint(curious, visitPath);
				return LizStateName.Curious;
			}
		}

		if (LizDebug.isStateAllowed(LizStateName.Choreo) && this.playerIdle.getIdleSeconds() > this.leanAfterIdleSeconds) {
			let leanPath: Vector[] | null = null;
			const lean = this.points.pickRandom<LizChoreoPoint>(LizTagClass.Choreo, playerPos, this.leanSearchDistance, p => p.ambient, p => {
				leanPath = this.findWalkablePath(p.position, this.maxLeanWalk);
				return leanPath !== null;
			});
			if (lean !== null) {
				this.choreoState.setPoint(lean, leanPath);
				return LizStateName.Choreo;
			}
		}

		if (LizDebug.isStateAllowed(LizStateName.Wander) && Time() - this.lastWanderTime > this.wanderCooldownSeconds && RandomFloat(0, 1) < this.wanderChance) {
			this.lastWanderTime = Time();
			return LizStateName.Wander;
		}

		return LizStateName.Idle;
	}

	/**
	 * A coin she can see but can't get to, like on top of a shelf. She leaves that one to the player.
	 */
	private pointOutUnreachableCoin(eyes: Vector) {
		if (this.speech.isSpeaking()) {
			return;
		}

		const coin = this.points.findNearest(LizTagClass.Money, this.getPosition(), this.coinPointOutDistance,
			p => this.points.isPointOutAvailable(p) && !this.points.isHeld(p) && !this.points.isReachable(p, this.coinReach) && this.points.canSee(p, eyes, this.getEntity()));
		if (coin === null) {
			return;
		}

		this.points.markPointedOut(coin);
		this.lookAt.glanceAt(this.points.getPosition(coin), 2.5, coin.entity);
		const clip = getClipByName(this.unreachableCoinClips[RandomInt(0, this.unreachableCoinClips.length - 1)]);
		if (clip !== null) {
			this.speech.queueClip(clip);
		}
	}

	/**
	 * The player put a coin in their pocket
	 */
	public onCoinPocketed(count: number) {
		if ((count !== 1 && count % 3 !== 0) || this.speech.isSpeaking()) {
			return;
		}

		const clip = getSpeechClip(LizSpeechTag.PlayerFoundMoney, null, null);
		if (clip !== null) {
			this.speech.queueClip(clip);
		}
	}

	/**
	 * Lets a coin the player just caught register as a catch before it can be pocketed
	 */
	public isWaitingForCatch(coin: CBaseEntity): boolean {
		return this.stateManager.isCurrentState(LizStateName.Throwing) && this.throwingState.isWaitingForCatch(coin);
	}

	private isInPlayerView(position: Vector): boolean {
		const dot = this.getPlayerViewDot(position);
		return dot !== null && dot > this.playerViewCos;
	}

	/**
	 * Cosine of the angle between where the player is looking and the position. Null with no headset.
	 */
	public getPlayerViewDot(position: Vector): number | null {
		const hmd = this.player.GetHMDAvatar();
		if (hmd === null) {
			return null;
		}

		return hmd.GetForwardVector().Dot(subVector(position, hmd.GetAbsOrigin()).Normalized());
	}

	private setState(stateName: LizStateName) {
		// Don't let a walk carry over into the next state. States that walk start their own path in enter.
		this.move.stop();
		this.stateManager.setState(stateName);
	}

	/**
	 * Forces a state from the console. Curious and choreo use the nearest point, ignoring cooldowns.
	 */
	private forceState(stateName: string) {
		if (stateName === LizStateName.Curious) {
			this.points.resetCooldowns();
			const point = this.points.findNearest<LizInterestPoint>(LizTagClass.Interest, this.getPosition(), 100000, p => this.points.isVisitable(p));
			if (point === null) {
				print("[Liz] no visitable interest points in the map");
				return;
			}
			this.curiousState.setPoint(point);
		} else if (stateName === LizStateName.Choreo) {
			this.points.resetCooldowns();
			const point = this.points.findNearest<LizChoreoPoint>(LizTagClass.Choreo, this.getPosition(), 100000);
			if (point === null) {
				print("[Liz] no choreo points in the map");
				return;
			}
			this.choreoState.setPoint(point);
		} else if (this.stateManager.getState(stateName) === undefined) {
			print("[Liz] unknown state " + stateName);
			return;
		}

		this.setState(stateName as LizStateName);
	}

	private registerDebugCommands() {
		LizDebug.registerGlobals({
			liz_state: (stateName: string) => this.forceState(stateName),
			liz_reset_points: () => this.points.resetCooldowns(),
			liz_points: () => this.drawPoints(),
		});
	}

	private drawPoints() {
		for (const point of this.points.getPoints()) {
			if (!this.points.isValid(point)) {
				continue;
			}

			const pos = this.points.getPosition(point);
			const available = this.points.isAvailable(point);
			const label = LizTagClass[point.tagClass] + " " + point.entity.GetName() + (available ? "" : " (cooldown)");
			DebugDrawSphere(pos, available ? Vector(0, 255, 0) : Vector(255, 0, 0), 1, 8, false, 15);
			DebugDrawText(addVector(pos, Vector(0, 0, 16)), label, false, 15);

			if (point.tagClass === LizTagClass.Interest) {
				const interestPoint = point as LizInterestPoint;
				const standSpot = this.points.getStandSpot(point);
				if (standSpot !== null) {
					const visitable = this.points.isVisitable(interestPoint);
					const forced = interestPoint.visit === LizVisitMode.Always;
					const color = !visitable ? Vector(128, 128, 128) : forced ? Vector(255, 255, 0) : Vector(0, 255, 0);
					DebugDrawLine(pos, standSpot, color.x, color.y, color.z, false, 15);
				}
			}
		}
	}

	/**
	 * Called when liz gets teleported back to the player
	 */
	public onAbandon() {
		this.setState(LizStateName.Idle);
	}

	public onPlayerReady(event: LizPlayerReadyEvent) {
		if (this.stateManager.isCurrentState(LizStateName.Throwing)) {
			this.stateManager.onPlayerReady(event);
			return;
		}

		if (event.userID === this.player.GetUserID()) {
			this.onActivated();
		}
	}

	/**
	 * The player double clicked. Looking at her says hello, looking at something shows it to her.
	 */
	private onActivated() {
		if (LizDebug.getActivationMode() === "lean") {
			this.pulsePlayerHands(1);
			this.forceLean();
			return;
		}

		if (Time() - this.lastActivationTime < this.activationDebounceSeconds) {
			return;
		}

		// A pulse means she heard. No pulse means nothing was being looked at, or it was a repeat click.
		if (this.attention.isPlayerLookingAtMe()) {
			this.lastActivationTime = Time();
			this.pulsePlayerHands(1);
			this.attention.greet();
			this.beginAttentive();
			return;
		}

		const point = this.attention.findPointPlayerIsLookingAt();
		if (point !== null) {
			this.lastActivationTime = Time();
			this.pulsePlayerHands(1);
			this.attention.showPoint(point);
			return;
		}

		const lean = this.attention.findLeanPlayerIsLookingAt();
		if (lean !== null && this.requestLean(lean)) {
			this.lastActivationTime = Time();
			this.pulsePlayerHands(1);
		}
	}

	/**
	 * Goes and leans at a specific spot if she can get there
	 */
	public requestLean(lean: LizChoreoPoint): boolean {
		if (!this.canReact()) {
			return false;
		}

		const path = this.findWalkablePath(lean.position, this.maxLeanWalk);
		if (path === null) {
			return false;
		}

		this.attentiveUntil = 0;
		this.choreoState.setPoint(lean, path);
		this.setState(LizStateName.Choreo);
		return true;
	}

	/**
	 * Drops what she's doing to come stand with the player and pay attention to them
	 */
	private beginAttentive() {
		this.attentiveUntil = Time() + this.attentiveSeconds;
		if (!this.canReact()) {
			return;
		}

		if (LizDebug.isFollowEnabled() && this.getPlayerDistance() > this.attentiveDistance) {
			this.setState(LizStateName.Following);
		} else {
			this.setState(LizStateName.Idle);
		}
	}

	public isAttentive(): boolean {
		return Time() < this.attentiveUntil;
	}

	public getAttentiveSecondsLeft(): number {
		return Math.max(0, this.attentiveUntil - Time());
	}

	private forceLean() {
		this.points.resetCooldowns();
		const lean = this.points.findNearest<LizChoreoPoint>(LizTagClass.Choreo, this.getPosition(), 100000, p => p.ambient);
		if (lean === null) {
			print("[Liz] no lean points in the map");
			return;
		}

		LizDebug.log("forcing lean at", lean.entity.GetName());
		this.choreoState.setPoint(lean);
		this.setState(LizStateName.Choreo);
	}

	public pulsePlayerHands(strength: number) {
		// Hands hang off the HMD avatar, not the player
		const hmd = this.player.GetHMDAvatar();
		if (hmd === null) {
			return;
		}

		for (let i = 0; i < 2; i++) {
			const hand = hmd.GetVRHand(i);
			if (hand !== null) {
				hand.FireHapticPulse(strength);
			}
		}
	}

	public onObjectCaught(event: LizObjectCaughtEvent) {
		this.stateManager.onObjectCaught(event);
	}

	public onGunPoint(event: LizGunPointEvent) {
		if (this.stateManager.isCurrentState(LizStateName.AvoidGun)) {
			return;
		}

		this.setState(LizStateName.AvoidGun);
	}

	/**
	 * Returns the currently focused player
	 */
	public getPlayer(): CBasePlayer {
		return this.player;
	}

	/**
	 * Return the underlying entity reference
	 */
	public getEntity(): CBaseAnimating {
		return this.entity as CBaseAnimating;
	}

	public getSpeech(): SpeechComponent {
		return this.speech;
	}

	public getLookAt(): LookAtComponent {
		return this.lookAt;
	}

	public getEmotion(): EmotionComponent {
		return this.emotion;
	}

	public getMove(): MoveComponent {
		return this.move;
	}

	public getAttention(): AttentionComponent {
		return this.attention;
	}

	public getClickHint(): ClickHintComponent {
		return this.clickHint;
	}

	public getCoins(): CoinComponent {
		return this.coins;
	}

	/**
	 * Turning her whole body only makes sense while she's standing still in her normal pose, not leaning on a wall
	 */
	public canTurnBody(): boolean {
		return !this.move.isMoving() && this.sequence === "standing_idle";
	}

	public isState(stateName: LizStateName): boolean {
		return this.stateManager.isCurrentState(stateName);
	}

	/**
	 * Returns true if the current state lets her react to things like smells
	 */
	public canReact(): boolean {
		const state = this.stateManager.getCurrentState();
		return state !== null && state.allowsReactions();
	}

	/**
	 * Returns true if the current state lets her look around at things
	 */
	public canGlance(): boolean {
		const state = this.stateManager.getCurrentState();
		return state !== null && state.allowsGlances();
	}

	public getPoints(): LizPoints {
		return this.points;
	}

	public getPosition(): Vector {
		return this.entity.GetAbsOrigin();
	}

	/**
	 * Where the player is actually standing. The player origin is the center of their play space,
	 * which can be a long way from where they physically are.
	 */
	public getPlayerFeet(): Vector {
		const origin = this.player.GetAbsOrigin();
		const hmd = this.player.GetHMDAvatar();
		if (hmd === null) {
			return origin;
		}

		const eyes = hmd.GetAbsOrigin();
		return Vector(eyes.x, eyes.y, origin.z);
	}

	/**
	 * A spot on the floor in front of the player, or behind for a negative distance, randomly off to one side
	 */
	public getFloorNearPlayer(forwardDistance: number, sideRange: number): Vector {
		const hmd = this.player.GetHMDAvatar();
		const view: CBaseEntity = hmd !== null ? hmd : this.player;
		const feet = this.getPlayerFeet();
		const offset = addVector(mulVector(view.GetForwardVector(), forwardDistance as Vector), mulVector(view.GetRightVector(), RandomFloat(-sideRange, sideRange) as Vector));
		const start = Vector(feet.x + offset.x, feet.y + offset.y, hmd !== null ? hmd.GetAbsOrigin().z : feet.z + 64);

		const floorTrace = new LineTrace(start, subVector(start, Vector(0, 0, 1000)));
		floorTrace.setIgnoreEntity(this.getEntity());
		const result = floorTrace.run();
		return result.hasHit() ? result.getHitPosition() : start;
	}

	public getPlayerDistance(): number {
		return VectorDistance(this.getPlayerFeet(), this.getPosition());
	}

	public getHeadOffset(): number {
		return this.headOffset;
	}

	public getEyePosition(): Vector {
		return this.getEntity().GetAttachmentOrigin(this.eyesAttachment);
	}

	public getHeadPosition(): Vector {
		const pos = this.getPosition();
		return Vector(pos.x, pos.y, pos.z + this.headOffset);
	}

	/**
	 * Returns true if the player is looking at Elizabeth.
	 */
	public isPlayerLooking(): boolean {
		return this.playerLooking.isLooking();
	}

	/**
	 * Plays a sequence. Does nothing if it's already playing, unless restart is set.
	 * Use restart for one-shot sequences that need to play from the start again.
	 */
	public setSequence(sequence: string, restart: boolean = false) {
		if (!restart && this.sequence === sequence) {
			return;
		}

		this.sequence = sequence;
		this.getEntity().ResetSequence(sequence);
	}

	public getSequence(): string {
		return this.sequence;
	}

	/**
	 * Turns liz to face the player. Instant snaps, for when she has to be facing them right now (throwing).
	 */
	public facePlayer(instant: boolean = false) {
		const hmd = this.player.GetHMDAvatar();
		const target = hmd !== null ? hmd.GetAbsOrigin() : this.player.GetAbsOrigin();
		this.move.faceTowards(target, instant);
	}
}
