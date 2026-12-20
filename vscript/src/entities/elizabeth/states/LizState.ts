import Elizabeth from "../Elizabeth";
import { LizGunPointEvent, LizObjectCaughtEvent, LizPlayerReadyEvent } from "../../../events/BioshockEvents";
import LizEventHandler from "../lizEvents";

export enum LizStateName {
	Idle = 'idle',
	Curious = 'curious',
	Throwing = 'throwing',
	Following = 'following',
	Choreo = 'choreo',
	AvoidGun = 'avoid_gun',
	Wander = 'wander',
	Tutorial = 'tutorial',
}

/**
 * Encapsulates behaviors for a state in the state machine.
 */
export abstract class LizState implements LizEventHandler {
	private stateName: string;
	protected liz: Elizabeth;

	protected constructor(stateName: string, liz: Elizabeth) {
		this.stateName = stateName;
		this.liz = liz;
	}

	public getStateName(): string {
		return this.stateName;
	}

	/**
	 * Called when the state is entered.
	 */
	public enter(): void {

	}

	/**
	 * Called when the state is exited.
	 */
	public exit(): void {

	}

	/**
	 * Called every tick while the state is active.
	 */
	public update(delta: number): void {

	}

	/**
	 * Returns true if the state is completed.
	 * Finite states should return true when they are done.
	 */
	public isCompleted(): boolean {
		return false;
	}

	/**
	 * How far the player can get before liz drops this state to catch up.
	 * Infinity means the state can't be interrupted by distance.
	 */
	public getComfortDistance(): number {
		return 350;
	}

	/**
	 * Returns true if liz can glance around at things while in this state.
	 */
	public allowsGlances(): boolean {
		return false;
	}

	/**
	 * Returns true if liz can react to things she walks past (smells) while in this state.
	 */
	public allowsReactions(): boolean {
		return true;
	}

	public onPlayerReady(event: LizPlayerReadyEvent): void {
	}

	public onObjectCaught(event: LizObjectCaughtEvent): void {
	}

	public onGunPoint(event: LizGunPointEvent): void {
	}
}
