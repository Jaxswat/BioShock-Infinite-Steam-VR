
export function sqrMagnitude(v: Vector): number {
	return v.x * v.x + v.y * v.y + v.z * v.z;
}

/**
 * A value that eases towards a target like a critically damped spring.
 * Starts and stops smoothly, and never overshoots.
 */
export class SmoothedValue {
	public value: number;
	private velocity: number;

	public constructor(value: number = 0) {
		this.value = value;
		this.velocity = 0;
	}

	/**
	 * smoothTime is roughly how long it takes to get there, maxSpeed caps units per second
	 */
	public update(target: number, smoothTime: number, maxSpeed: number, delta: number): number {
		if (delta <= 0) {
			return this.value;
		}

		const omega = 2 / smoothTime;
		const x = omega * delta;
		const decay = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);

		const maxChange = maxSpeed * smoothTime;
		const change = Math.max(-maxChange, Math.min(maxChange, this.value - target));
		const clampedTarget = this.value - change;

		const temp = (this.velocity + omega * change) * delta;
		this.velocity = (this.velocity - omega * temp) * decay;
		let result = clampedTarget + (change + temp) * decay;

		if ((target - this.value > 0) === (result > target)) {
			result = target;
			this.velocity = 0;
		}

		this.value = result;
		return result;
	}

	public reset(value: number = 0) {
		this.value = value;
		this.velocity = 0;
	}
}
