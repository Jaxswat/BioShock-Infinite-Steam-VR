import { pickWeighted } from "./lizPoints";

export enum LizSpeechType {
	Speech = 0,
	NonSpeech = 1,
	Singing = 2
}

export enum LizSpeechTag {
	Default = 0,
	Greeting = 1,
	Hmm = 2,
	LookAtThis = 3,
	Smelly = 4,
	FoundMoney = 5,
	CatchMoney = 6,
	PlayerFoundMoney = 7,
	Toss = 8,
	Chirp = 9,
	Body = 10,
	Oh = 11,
	GunPoint = 12,
	PlayerBump = 13,
	Acknowledge = 14,
}

export enum LizSpeechSentiment {
	StrongDislike = 0.0,
	Dislike = 0.25,
	Neutral = 0.5,
	Like = 0.75,
	StrongLike = 1.0
}

export enum LizSpeechIntensity {
	Somber = 0.0,
	Neutral = 0.25,
	Cheerful = 0.5,
	Assertive = 0.75,
	Yelling = 1.0
}

/**
 * Lines that only make sense in a specific situation. Never picked at random, only played by name.
 */
const scriptedClipNames = new Set<string>([
	"liz_clip_chirps_you_can_stop_shooting_hes_dead",
	"liz_clip_chirps_do_you_want_this",
]);

/**
 * Lines that call the player over. Only make sense when the player is far away from what she's on about.
 */
const summonClipNames = new Set<string>([
	"liz_clip_look_at_this_booker_here",
	"liz_clip_look_at_this_come_look_at_these",
	"liz_clip_look_at_this_look_mr_dewitt01",
	"liz_clip_look_at_this_over_here01",
	"liz_clip_look_at_this_over_here02",
	"liz_clip_look_at_this_i_think_you_should_see_this",
]);

let soundIdSequence = 0;
export class LizSpeechClip {
	public id: number;
	public name: string;
	public assetName: string;
	public assetPath: string;
	public tag: LizSpeechTag
	public type: LizSpeechType;
	public sentiment: LizSpeechSentiment;
	public intensity: LizSpeechIntensity;
	public animated: boolean;
	public summon: boolean;
	public scripted: boolean;
	public framerate: number;
	public keyframes: number[];

	constructor(assetName: string, assetPath: string, tag: LizSpeechTag | null, type: LizSpeechType | null, sentiment: LizSpeechSentiment | null, intensity: LizSpeechIntensity | null, framerate: number, keyframes: number[]) {
		this.id = ++soundIdSequence;
		this.name = assetName;
		this.assetName = assetName;
		this.assetPath = assetPath;
		this.tag = tag !== null ? tag : LizSpeechTag.Default;
		this.type = type !== null ? type : LizSpeechType.Speech;
		this.sentiment = sentiment !== null ? sentiment : LizSpeechSentiment.Neutral;
		this.intensity = intensity !== null ? intensity : LizSpeechIntensity.Neutral;
		this.animated = framerate > 0;
		this.summon = summonClipNames.has(assetName);
		this.scripted = scriptedClipNames.has(assetName);
		this.framerate = framerate;
		this.keyframes = keyframes;
	}
}

export interface LizSpeechOptions {
	/**
	 * Allow lines that call the player over
	 */
	allowSummon?: boolean;
}

const lizSpeechClips: LizSpeechClip[] = [];

// Recently picked clip IDs, newest last. Recent clips are heavily penalized so she doesn't repeat herself.
const recentClipIDs: number[] = [];
const recentClipLimit = 16;

export function registerSpeechClip(assetName: string, assetPath: string, tag: LizSpeechTag | null, type: LizSpeechType | null, sentiment: LizSpeechSentiment | null, intensity: LizSpeechIntensity | null, framerate: number, keyframes: number[]) {
	lizSpeechClips.push(new LizSpeechClip(assetName, assetPath, tag, type, sentiment, intensity, framerate, keyframes));
};

export function getClipByID(clipID: number): LizSpeechClip | null {
	return lizSpeechClips[clipID - 1] || null;
}

export function getClipByName(name: string): LizSpeechClip | null {
	return lizSpeechClips.find(c => c.name === name) || null;
}

/**
 * Picks a random clip for a tag. Clips closer to the wanted sentiment/intensity are more likely,
 * and anything played recently is unlikely to come up again.
 */
export function getSpeechClip(tag: LizSpeechTag, sentiment: number | null, intensity: number | null, options?: LizSpeechOptions): LizSpeechClip | null {
	const allowSummon = options !== undefined && options.allowSummon === true;
	const candidates: LizSpeechClip[] = [];
	const weights: number[] = [];
	let totalWeight = 0;

	for (const clip of lizSpeechClips) {
		if (clip.tag !== tag || clip.scripted || (clip.summon && !allowSummon)) {
			continue;
		}

		let weight = 1;
		if (sentiment !== null) {
			weight *= Math.exp(-Math.abs(clip.sentiment - sentiment) * 5);
		}
		if (intensity !== null) {
			weight *= Math.exp(-Math.abs(clip.intensity - intensity) * 3);
		}

		const recentIndex = recentClipIDs.indexOf(clip.id);
		if (recentIndex === recentClipIDs.length - 1 && recentIndex >= 0) {
			weight *= 0.001;
		} else if (recentIndex >= 0) {
			weight *= 0.05;
		}

		candidates.push(clip);
		weights.push(weight);
		totalWeight += weight;
	}

	const picked = pickWeighted(candidates, weights, totalWeight);
	if (picked === null) {
		return null;
	}

	recentClipIDs.push(picked.id);
	if (recentClipIDs.length > recentClipLimit) {
		recentClipIDs.shift();
	}

	return picked;
}
