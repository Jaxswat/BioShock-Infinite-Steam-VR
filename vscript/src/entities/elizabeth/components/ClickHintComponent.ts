import LizComponent from "./LizComponent";
import Elizabeth from "../Elizabeth";
import { LizStateName } from "../states/LizState";
import { LizDebug } from "../lizDebug";

export const CLICK_HINT_MODEL = "models/quad.vmdl";

/**
 * Floating "double click" picture above her head for players who haven't figured out how to catch a coin.
 * Spawned once and kept around, hidden by turning off rendering.
 */
export default class ClickHintComponent extends LizComponent {
	private readonly quadSize = 16;
	// Gap between the top of her head and the bottom of the picture
	private readonly headClearance = 18;
	// Grows with distance so it stays readable, starting past this distance
	private readonly scaleStartDistance = 120;
	private readonly maxScale = 3;
	// Coin throws: shown on the first one, then only on the next throw after a missed one, twice at most
	private readonly coinHintDelaySeconds = 1.5;
	private readonly maxFailureHints = 2;

	private hint: CBaseEntity | null;
	private visible: boolean;
	private rendering: boolean;
	private shownTime: number;
	private maxVisibleSeconds: number;
	private headAttachment: number;
	private seenFirstCoinThrow: boolean;
	private lastThrowMissed: boolean;
	private failureHintsShown: number;

	public constructor(liz: Elizabeth) {
		super(liz);
		this.hint = null;
		this.visible = false;
		this.rendering = true;
		this.shownTime = 0;
		this.maxVisibleSeconds = 0;
		this.headAttachment = liz.getEntity().ScriptLookupAttachment("head");
		this.seenFirstCoinThrow = false;
		this.lastThrowMissed = false;
		this.failureHintsShown = 0;
	}

	/**
	 * Called when she holds out a coin. Returns how long until the hint should appear, or -1 for no hint this time.
	 */
	public startCoinThrow(): number {
		if (!this.seenFirstCoinThrow) {
			this.seenFirstCoinThrow = true;
			return this.coinHintDelaySeconds;
		}

		if (this.lastThrowMissed && this.failureHintsShown < this.maxFailureHints) {
			this.failureHintsShown++;
			return this.coinHintDelaySeconds;
		}

		return -1;
	}

	public recordSuccess() {
		this.lastThrowMissed = false;
		this.hide();
	}

	public recordMiss() {
		this.lastThrowMissed = true;
		this.hide();
	}

	public show(maxSeconds: number) {
		if (!this.visible) {
			this.visible = true;
			this.shownTime = Time();
			this.maxVisibleSeconds = maxSeconds;
		}
	}

	public hide() {
		this.visible = false;
	}

	public isVisible(): boolean {
		return this.visible;
	}

	private isShowing(): boolean {
		return this.visible || LizDebug.isClickHintForced();
	}

	private ensureSpawned() {
		if (this.hint !== null && IsValidEntity(this.hint)) {
			return;
		}

		this.hint = SpawnEntityFromTableSynchronous("prop_dynamic", {
			model: CLICK_HINT_MODEL,
			origin: this.liz.getHeadPosition(),
		});
		this.rendering = true;
		this.setRendering(false);
	}

	private setRendering(rendering: boolean) {
		if (this.hint === null || this.rendering === rendering) {
			return;
		}

		SetRenderingEnabled(this.hint.GetEntityHandle(), rendering);
		this.rendering = rendering;
	}

	public update(delta: number): void {
		const allowed = this.liz.isState(LizStateName.Throwing) || this.liz.isState(LizStateName.Tutorial);
		if (this.visible && (!allowed || Time() - this.shownTime > this.maxVisibleSeconds)) {
			this.hide();
		}
	}

	public updatePose(delta: number): void {
		this.ensureSpawned();
		const hint = this.hint!;

		const hmd = this.liz.getPlayer().GetHMDAvatar();
		this.setRendering(this.isShowing() && hmd !== null);
		if (hmd === null) {
			return;
		}

		const eyes = hmd.GetAbsOrigin();
		const entity = this.liz.getEntity();
		const head = entity.GetAttachmentOrigin(this.headAttachment);

		const distance = VectorDistance(eyes, head);
		const scale = Math.max(1, Math.min(this.maxScale, distance / this.scaleStartDistance));
		const position = addVector(head, Vector(0, 0, this.headClearance + (this.quadSize * scale) / 2));

		// The quad faces +X, so point that at the player's eyes
		const toEyes = subVector(eyes, position);
		const flatDistance = Vector(toEyes.x, toEyes.y, 0).Length();
		const yaw = Rad2Deg(Math.atan2(toEyes.y, toEyes.x));
		const pitch = -Rad2Deg(Math.atan2(toEyes.z, flatDistance));

		hint.SetAbsOrigin(position);
		hint.SetAbsAngles(pitch, yaw, 0);
		hint.SetAbsScale(scale);
	}
}
