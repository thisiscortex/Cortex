import fs from 'node:fs';
import path from 'node:path';

const SAMPLE_RATE = 44_100;
const PEAK = 0.707;

function envelope(time, duration, attack = 0.012, decay = 5) {
  const onset = Math.min(1, time / attack);
  const tail = Math.max(0, 1 - time / duration);
  return onset * tail * Math.exp(-decay * time / duration);
}

function normalize(samples) {
  const peak = samples.reduce((largest, sample) => Math.max(largest, Math.abs(sample)), 0) || 1;
  return samples.map((sample) => sample * PEAK / peak);
}

function render(duration, sampleAt) {
  const count = Math.round(duration * SAMPLE_RATE);
  return normalize(Array.from({ length: count }, (_, index) => sampleAt(index / SAMPLE_RATE, duration)));
}

function tone(time, frequency, phase = 0) {
  return Math.sin(2 * Math.PI * frequency * time + phase);
}

const sounds = {
  chime: render(0.72, (time, duration) => {
    const first = tone(time, 659.25) * envelope(time, duration, 0.01, 5.2);
    const secondTime = time - 0.16;
    const second = secondTime < 0 ? 0 : tone(secondTime, 880) * envelope(secondTime, duration - 0.16, 0.008, 4.4);
    return first * 0.72 + second;
  }),
  pulse: render(0.55, (time) => {
    const tap = (start) => {
      const local = time - start;
      if (local < 0 || local > 0.18) return 0;
      return (tone(local, 392) + tone(local, 784) * 0.22) * envelope(local, 0.18, 0.006, 6);
    };
    return tap(0) + tap(0.21) * 0.86;
  }),
  bell: render(0.82, (time, duration) => {
    const env = envelope(time, duration, 0.004, 5.8);
    return env * (tone(time, 523.25) + tone(time, 1_046.5, 0.25) * 0.38 + tone(time, 1_569.75, 0.5) * 0.18);
  }),
};

function wav(samples) {
  const buffer = Buffer.alloc(44 + samples.length * 2);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + samples.length * 2, 4);
  buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(SAMPLE_RATE, 24);
  buffer.writeUInt32LE(SAMPLE_RATE * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((sample, index) => buffer.writeInt16LE(Math.round(sample * 32_767), 44 + index * 2));
  return buffer;
}

const outputArg = process.argv.indexOf('--out');
const output = outputArg >= 0 && process.argv[outputArg + 1]
  ? path.resolve(process.argv[outputArg + 1])
  : path.resolve('public', 'sounds');
fs.mkdirSync(output, { recursive: true });
for (const [name, samples] of Object.entries(sounds)) {
  fs.writeFileSync(path.join(output, `${name}.wav`), wav(samples));
}
