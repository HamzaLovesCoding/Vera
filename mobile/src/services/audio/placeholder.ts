/**
 * Generated demo media for the web preview and the simulator, where there is no mic or camera.
 * Both are built in memory; the mock ML service on the backend ignores their content.
 */
import { base64ToBytes } from '../../util/base64';
import { encodeWav, TARGET_SAMPLE_RATE } from './pcm';

/** A soft, short two-note chime (quiet, faded in and out) as a 16 kHz mono WAV. */
export function placeholderWav(seconds = 1.5): Uint8Array {
  const total = Math.round(TARGET_SAMPLE_RATE * seconds);
  const samples = new Int16Array(total);
  const fade = Math.round(TARGET_SAMPLE_RATE * 0.08);
  for (let i = 0; i < total; i += 1) {
    const t = i / TARGET_SAMPLE_RATE;
    const freq = t < seconds / 2 ? 440 : 523.25;
    const envelope = Math.min(1, i / fade, (total - i) / fade);
    samples[i] = Math.round(Math.sin(2 * Math.PI * freq * t) * 0.08 * envelope * 0x7fff);
  }
  return encodeWav(samples, TARGET_SAMPLE_RATE);
}

/** A 48 x 32 soft teal PNG, standing in for the camera frame. */
const PLACEHOLDER_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAADAAAAAgCAIAAADbtmxLAAAD6UlEQVR42iXSCYoFNRiF0bf/lSmiiCiiSHenhlRqnidE8NXpcBbwcf+8fggfj4ycgpJIRaKmoaWj//hhYGRiZmFlY+fg5OL+eP0YPh4ZOQUlkYpETUNLR//x48DIxMzCysbOwcnFO+in8PnIyCkoiVQkahpaOvrPnwZGJmYWVjZ2Dk4u7s/Xz+HzkZFTUBKpSNQ0tHT0nz8PjEzMLKxs7BycXLyDfglfj4ycgpJIRaKmoaWj//plYGRiZmFlY+fg5OL+ev0awiMjp6AkUpGoaWjp6MOvAyMTMwsrGzsHJxd3eP0WwiMjp6AkUpGoaWjp6MNvAyMTMwsrGzsHJxfvoN9D9sjIKSiJVCRqGlo6+uz3gZGJmYWVjZ2Dk4s7e/0R8kdGTkFJpCJR09DS0ed/DIxMzCysbOwcnFzc+evPkD8ycgpKIhWJmoaWjj7/c2BkYmZhZWPn4OTiHfRXKB4ZOQUlkYpETUNLR1/8NTAyMbOwsrFzcHJxF6+/Q/HIyCkoiVQkahpaOvri74GRiZmFlY2dg5OLd9A/oXxk5BSURCoSNQ0tHX35z8DIxMzCysbOwcnFXb4+Qnxk5BSURCoSNQ0tHX38GBiZmFlY2dg5OLm44+srxEdGTkFJpCJR09DS0cevgZGJmYWVjZ2Dk4t3UAjVIyOnoCRSkahpaOnoqzAwMjGzsLKxc3BycVevPKRHRk5BSaQiUdPQ0tGnfGBkYmZhZWPn4OTiTq8ypEdGTkFJpCJR09DS0adyYGRiZmFlY+fg5OIdFEP9yMgpKIlUJGoaWjr6Og6MTMwsrGzsHJxc3PUrhfqR8X2Pgu8pIhWJmoaWjr5OAyMTMwsrGzsHJxfvoCY0j4ycgpJIRaLm+7V09E0zMDIxs7CysXNwcnE3ry60j4ycgpJIRaKmoaWjb7uBkYmZhZWNnYOTi7t99aF9ZOQUlEQqEjUNLR192w+MTMwsrGzsHJxcvIPG0D0ycgpKIhWJmobvOTr6bhwYmZhZWNnYOTi5uLvXHPpHRk5BSaQiUdPwPUFH388DIxMzCysbOwcnF3f/WkL/yMgpKIlUJGoavq/R0ffLwMjEzMLKxs7BycU7aAvDIyOnoCRSkahpaOnoh21gZGJmYWVj5+Dk4h5eRxgeGTkFJZGKRE1DS0c/HAMjEzMLKxs7BycX76ArjI+MnIKSSEWipqHl+0f24zUwMjGzsLKxc3BycY+vO0yPjJyCkkhFoqahpaOf7oGRiZmFlY2dg5OLe3r9G6ZHRk5BSaQiUdPQ0tFP/w6MTMwsrGzsHJxcvIP+C/MjI6egJFKRqGlo6ejn/wZGJmYWVjZ2Dk4u7vl/0cxF4cgmQ8sAAAAASUVORK5CYII=';

export function placeholderPng(): Uint8Array {
  return base64ToBytes(PLACEHOLDER_PNG_BASE64);
}
