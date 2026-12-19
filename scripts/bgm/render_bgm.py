#!/usr/bin/env python3
"""フリック名言の BGM「ことばのビーム」を合成して MP3 に書き出す。

サンプル音源・既存曲・外部の素材は使わない。エレピ・ギター・ベース・シンセ・太鼓・残響まで、
すべてこのファイルの数式で音を作り、楽譜もこのファイルに書いてある。

  python scripts/bgm/render_bgm.py               # site/audio/kotoba-beam.mp3 を書き出す
  python scripts/bgm/render_bgm.py --wav DIR     # 確認用の WAV とスペクトログラムも書き出す

必要なもの: Python 3.10 以降、numpy、scipy、numba、soundfile（libsndfile 1.1 以降。MP3 の書き出しに使う）

ファイルの中身（秒）。ゲームはこの配置どおりにループさせる（site/js/sound.js の BGM_TRACK）。
  0〜8       イントロ（4小節）
  8〜72      本編（32小節）。8.25〜72.25 をループさせる。前後の 0.25 秒は、ループの継ぎ目と同じ音
  72.5〜77.5 ノーミスが続いたときに重ねるタンバリンと手拍子（2小節）。73〜77 をループさせる
  77.5〜80.5 壁が迫ったときに重ねる時計の音と鼓動（1小節）。78〜80 をループさせる
"""

import argparse
import json
import math
import zlib
from pathlib import Path

import numpy as np
import soundfile as sf
from numba import njit
from scipy import signal

SR = 44100
BPM = 120
BEAT = 60 / BPM
BAR = 4 * BEAT
STEP = BEAT / 4
SWING = 0.1
INTRO_BARS = 4
LOOP_BARS = 32
GUARD = 0.5
L0 = INTRO_BARS * BAR
P = LOOP_BARS * BAR
STREAK_BARS = 2
URGENT_BARS = 1
ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'site' / 'audio' / 'kotoba-beam.mp3'

# LFO の速さは 64 秒（ループの長さ）でちょうど割り切れる値にする。そうしないと周回ごとに音が変わる。
TREMOLO_HZ = 4.5
CHORUS_HZ = 0.5
VIBRATO_HZ = 5.5


def seed_of(*key):
    return zlib.crc32(repr(key).encode())


def rng_of(*key):
    return np.random.default_rng(seed_of(*key))


def hz(m):
    return 440.0 * 2 ** ((m - 69) / 12)


def step_time(step):
    t = step * STEP
    if step == math.floor(step) and int(step) % 2 == 1:
        t += SWING * STEP
    return t


# ---------------------------------------------------------------- フィルター


def sos(kind, f, order=2):
    return signal.butter(order, f, kind, fs=SR, output='sos')


def hpf(x, f, order=2):
    return signal.sosfilt(sos('highpass', f, order), x, axis=0)


def lpf(x, f, order=2):
    return signal.sosfilt(sos('lowpass', f, order), x, axis=0)


def bpf(x, lo, hi, order=2):
    return signal.sosfilt(sos('bandpass', [lo, hi], order), x, axis=0)


def biquad(kind, f, q=0.707, gain_db=0.0):
    a_ = 10 ** (gain_db / 40)
    w = 2 * math.pi * f / SR
    cw, sw = math.cos(w), math.sin(w)
    if kind == 'peak':
        alpha = sw / (2 * q)
        b = [1 + alpha * a_, -2 * cw, 1 - alpha * a_]
        a = [1 + alpha / a_, -2 * cw, 1 - alpha / a_]
    else:
        alpha = sw / 2 * math.sqrt(2)
        sa = 2 * math.sqrt(a_) * alpha
        if kind == 'lowshelf':
            b = [a_ * ((a_ + 1) - (a_ - 1) * cw + sa), 2 * a_ * ((a_ - 1) - (a_ + 1) * cw), a_ * ((a_ + 1) - (a_ - 1) * cw - sa)]
            a = [(a_ + 1) + (a_ - 1) * cw + sa, -2 * ((a_ - 1) + (a_ + 1) * cw), (a_ + 1) + (a_ - 1) * cw - sa]
        else:
            b = [a_ * ((a_ + 1) + (a_ - 1) * cw + sa), -2 * a_ * ((a_ - 1) + (a_ + 1) * cw), a_ * ((a_ + 1) + (a_ - 1) * cw - sa)]
            a = [(a_ + 1) - (a_ - 1) * cw + sa, 2 * ((a_ - 1) - (a_ + 1) * cw), (a_ + 1) - (a_ - 1) * cw - sa]
    return np.array([[b[0] / a[0], b[1] / a[0], b[2] / a[0], 1.0, a[1] / a[0], a[2] / a[0]]])


def eq(x, *bands):
    for kind, f, q, g in bands:
        x = signal.sosfilt(biquad(kind, f, q, g), x, axis=0)
    return x


# ---------------------------------------------------------------- 音を作る部品（numba）


@njit(cache=True)
def ks_render(exc, period, s, rho):
    """Karplus-Strong の弦。exc で弾き、rho（1周あたりの減衰）で鳴り終わる。"""
    n = rho.shape[0]
    out = np.zeros(n)
    d = period - s
    size = int(d)
    frac = d - size
    if frac < 0.1:
        size -= 1
        frac += 1.0
    c = (1.0 - frac) / (1.0 + frac)
    buf = np.zeros(size)
    idx = 0
    xprev = 0.0
    ax = 0.0
    ay = 0.0
    ne = exc.shape[0]
    for i in range(n):
        x = buf[idx]
        lp = (1.0 - s) * x + s * xprev
        xprev = x
        ap = c * lp + ax - c * ay
        ax = lp
        ay = ap
        y = rho[i] * ap
        if i < ne:
            y += exc[i]
        buf[idx] = y
        idx += 1
        if idx >= size:
            idx = 0
        out[i] = y
    return out


@njit(cache=True)
def blep(t, dt):
    if t < dt:
        t /= dt
        return t + t - t * t - 1.0
    if t > 1.0 - dt:
        t = (t - 1.0) / dt
        return t * t + t + t + 1.0
    return 0.0


@njit(cache=True)
def saw_osc(freq, phase):
    n = freq.shape[0]
    out = np.empty(n)
    for i in range(n):
        dt = freq[i] / SR
        out[i] = 2.0 * phase - 1.0 - blep(phase, dt)
        phase += dt
        if phase >= 1.0:
            phase -= 1.0
    return out


@njit(cache=True)
def square_osc(freq, phase):
    n = freq.shape[0]
    out = np.empty(n)
    for i in range(n):
        dt = freq[i] / SR
        v = 1.0 if phase < 0.5 else -1.0
        v += blep(phase, dt)
        p2 = phase + 0.5
        if p2 >= 1.0:
            p2 -= 1.0
        v -= blep(p2, dt)
        out[i] = v
        phase += dt
        if phase >= 1.0:
            phase -= 1.0
    return out


@njit(cache=True)
def svf(x, cutoff, q, mode):
    """Zavalishin の状態変数フィルター。mode 0: ローパス、1: バンドパス、2: ハイパス。"""
    n = x.shape[0]
    out = np.empty(n)
    ic1 = 0.0
    ic2 = 0.0
    k = 1.0 / q
    for i in range(n):
        fc = cutoff[i]
        if fc > 0.45 * SR:
            fc = 0.45 * SR
        g = math.tan(math.pi * fc / SR)
        a1 = 1.0 / (1.0 + g * (g + k))
        a2 = g * a1
        a3 = g * a2
        v3 = x[i] - ic2
        v1 = a1 * ic1 + a2 * v3
        v2 = ic2 + a2 * ic1 + a3 * v3
        ic1 = 2.0 * v1 - ic1
        ic2 = 2.0 * v2 - ic2
        if mode == 0:
            out[i] = v2
        elif mode == 1:
            out[i] = v1
        else:
            out[i] = x[i] - k * v1 - v2
    return out


@njit(cache=True)
def mod_delay(x, base, depth, rate, phase):
    n = x.shape[0]
    out = np.zeros(n)
    for i in range(n):
        d = base + depth * math.sin(2.0 * math.pi * rate * i / SR + phase)
        pos = i - d
        j = int(math.floor(pos))
        fr = pos - j
        if j >= 0:
            out[i] = x[j] * (1.0 - fr) + x[j + 1] * fr
    return out


@njit(cache=True)
def pingpong(xl, xr, d, fb, damp):
    n = xl.shape[0]
    yl = np.zeros(n)
    yr = np.zeros(n)
    sl = 0.0
    sr = 0.0
    for i in range(d, n):
        inp = 0.5 * (xl[i - d] + xr[i - d])
        sl = damp * sl + (1.0 - damp) * (inp + fb * yr[i - d])
        sr = damp * sr + (1.0 - damp) * (fb * yl[i - d])
        yl[i] = sl
        yr[i] = sr
    return yl, yr


@njit(cache=True)
def comp_gain(det, thr_db, ratio, att, rel, knee):
    n = det.shape[0]
    g = np.empty(n)
    aa = math.exp(-1.0 / (att * SR))
    ar = math.exp(-1.0 / (rel * SR))
    gr = 0.0
    slope = 1.0 - 1.0 / ratio
    for i in range(n):
        lvl = 20.0 * math.log10(det[i] + 1e-9)
        over = lvl - thr_db
        if over <= -knee / 2:
            target = 0.0
        elif over >= knee / 2:
            target = over * slope
        else:
            target = slope * (over + knee / 2) ** 2 / (2 * knee)
        if target > gr:
            gr = aa * gr + (1.0 - aa) * target
        else:
            gr = ar * gr + (1.0 - ar) * target
        g[i] = 10.0 ** (-gr / 20.0)
    return g


@njit(cache=True)
def follow(x, att, rel):
    n = x.shape[0]
    out = np.empty(n)
    aa = math.exp(-1.0 / (att * SR))
    ar = math.exp(-1.0 / (rel * SR))
    e = 0.0
    for i in range(n):
        v = x[i]
        if v > e:
            e = aa * e + (1.0 - aa) * v
        else:
            e = ar * e + (1.0 - ar) * v
        out[i] = e
    return out


@njit(cache=True)
def limiter_gain(peak, ceiling, look, rel):
    """先読みリミッター。山の look サンプル前から、なめらかに音量を下げ始める。"""
    n = peak.shape[0]
    req = np.empty(n)
    for i in range(n):
        req[i] = 1.0 if peak[i] <= ceiling else ceiling / peak[i]
    mins = np.empty(n)
    for i in range(n):
        m = 1.0
        for j in range(i, min(n, i + look + 1)):
            if req[j] < m:
                m = req[j]
        mins[i] = m
    g = np.empty(n)
    hist = np.ones(look)
    hsum = float(look)
    prev = 1.0
    ar = math.exp(-1.0 / (rel * SR))
    for i in range(n):
        hsum += mins[i] - hist[i % look]
        hist[i % look] = mins[i]
        target = hsum / look
        if target < prev:
            prev = target
        else:
            prev = ar * prev + (1.0 - ar) * target
        g[i] = prev
    return g


# ---------------------------------------------------------------- 楽器


def pan_gains(pan):
    th = (pan + 1) * math.pi / 4
    return math.cos(th) * math.sqrt(2), math.sin(th) * math.sqrt(2)


def place(buf, x, t, gain=1.0, pan=0.0):
    i = int(round(t * SR))
    if i < 0:
        x = x[-i:]
        i = 0
    if i >= len(buf) or len(x) == 0:
        return
    j = min(len(buf), i + len(x))
    seg = x[: j - i]
    if seg.ndim == 1:
        gl, gr = pan_gains(pan)
        buf[i:j, 0] += seg * gain * gl
        buf[i:j, 1] += seg * gain * gr
    else:
        buf[i:j] += seg * gain


def ep_note(midi, vel, dur):
    """FM 合成のエレピ。柔らかい胴鳴りと、強く弾いたときの金属的なアタック。"""
    f = hz(midi)
    n = int((dur + 1.4) * SR)
    t = np.arange(n) / SR
    ks = (261.6 / f) ** 0.5
    i1 = (0.3 + 1.7 * vel ** 1.6) * np.exp(-t / (0.45 * ks)) + 0.15
    body = np.sin(2 * np.pi * f * t + i1 * np.sin(2 * np.pi * f * t))
    i2 = (0.5 + 1.3 * vel) * np.exp(-t / 0.014)
    tine = np.sin(2 * np.pi * (f + 0.6) * t + i2 * np.sin(2 * np.pi * 14.0 * f * t)) * np.exp(-t / 0.3)
    amp = (1 - np.exp(-t / 0.0015)) * (0.45 * np.exp(-t / (0.32 * ks)) + 0.55 * np.exp(-t / (2.6 * ks)))
    rel = np.where(t < dur, 1.0, np.exp(-np.maximum(t - dur, 0) / 0.11))
    x = (0.85 * body + 0.2 * vel * tine) * amp * rel
    drive = 1.0 + 1.2 * vel
    return fade_out(np.tanh(drive * x) / math.tanh(drive) * vel ** 1.2)


def string_note(midi, vel, held, seed, t60=1.4, t60_rel=0.04, s=0.3, bright=0.55, pick=0.14, tail=0.25):
    f = hz(midi)
    period = SR / f
    n = int((held + tail) * SR)
    rng = np.random.default_rng(seed)
    size = int(period)
    e = rng.uniform(-1, 1, size)
    e = signal.lfilter([bright], [1, -(1 - bright)], e)
    k = max(1, int(pick * size))
    e[k:] -= 0.9 * e[:-k].copy()
    e -= e.mean()
    rho = np.full(n, 10 ** (-3 / (t60 * f)))
    rho[int(held * SR):] = 10 ** (-3 / (t60_rel * f))
    y = ks_render(e * vel, period, s, rho)
    fade = min(n, int(0.004 * SR))
    y[-fade:] *= np.linspace(1, 0, fade)
    return y


def lead_voice(midi, vel, dur, detune, glide_from=None, tone=1.0, release=0.14):
    f = hz(midi)
    n = int((dur + 2 * release + 0.02) * SR)
    t = np.arange(n) / SR
    pitch = np.full(n, float(midi))
    if glide_from is not None:
        pitch += (glide_from - midi) * np.exp(-t / 0.018)
    vib = np.clip((t - 0.18) / 0.3, 0, 1) * 0.11 * np.sin(2 * np.pi * VIBRATO_HZ * t)
    freq = 440.0 * 2 ** ((pitch + vib - 69) / 12)
    ph = (seed_of(midi, detune) % 1000) / 1000
    x = 0.5 * saw_osc(freq * 2 ** (detune / 1200), ph) + 0.5 * saw_osc(freq * 2 ** (-detune / 1200), 1 - ph)
    x += 0.22 * square_osc(freq * 0.5, 0.25)
    att = np.clip(t / 0.012, 0, 1)
    dec = 0.7 + 0.3 * np.exp(-t / 0.22)
    rel = np.where(t < dur, 1.0, np.exp(-np.maximum(t - dur, 0) / (release / 4)))
    env = att * dec * rel
    cutoff = np.minimum(14000, (f * 2.0 + 1500 * tone * (0.45 + 0.55 * np.exp(-t / 0.16))) * (0.7 + 0.5 * vel))
    y = svf(x, cutoff, 0.85, 0) * env
    return fade_out(np.tanh(1.3 * y) / math.tanh(1.3) * vel)


def pluck_note(midi, vel, dur):
    f = hz(midi)
    n = int((dur + 0.4) * SR)
    t = np.arange(n) / SR
    freq = np.full(n, f)
    x = 0.6 * saw_osc(freq * 1.003, 0.1) + 0.6 * square_osc(freq * 0.997, 0.6)
    env = np.clip(t / 0.003, 0, 1) * np.exp(-t / 0.22) * np.where(t < dur, 1.0, np.exp(-np.maximum(t - dur, 0) / 0.05))
    cutoff = f * 1.5 + 2600 * np.exp(-t / 0.06)
    return fade_out(svf(x, cutoff, 1.1, 0) * env * vel)


def pad_note(midis, vel, dur, key):
    n = int((dur + 1.1) * SR)
    t = np.arange(n) / SR
    out = np.zeros((n, 2))
    for k, m in enumerate(midis):
        for j, cents in enumerate((-9, 0, 9)):
            freq = np.full(n, hz(m) * 2 ** (cents / 1200))
            ph = (seed_of(key, k, j) % 997) / 997
            v = saw_osc(freq, ph)
            pan = (-0.7, 0.0, 0.7)[j] * (1 if k % 2 == 0 else -1)
            gl, gr = pan_gains(pan)
            out[:, 0] += v * gl
            out[:, 1] += v * gr
    out = lpf(out, 1500, 2)
    env = np.clip(t / 0.55, 0, 1) ** 1.5 * np.where(t < dur, 1.0, np.exp(-np.maximum(t - dur, 0) / 0.22))
    return fade_out(out * env[:, None] * vel / (len(midis) * 2.2), seconds=0.05)


# ---------------------------------------------------------------- 太鼓


def noise(rng, n):
    return rng.standard_normal(n)


def make_drum(name, variant):
    rng = rng_of('drum', name, variant)
    if name == 'kick':
        n = int(0.9 * SR)
        t = np.arange(n) / SR
        f = 47 + 115 * np.exp(-t / 0.03) + 16 * np.exp(-t / 0.2)
        body = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.3) * (1 - np.exp(-t / 0.0012))
        click = bpf(noise(rng, n) * np.exp(-t / 0.004), 2000, 7000) * 0.5 + np.sin(2 * np.pi * 1700 * t) * np.exp(-t / 0.005) * 0.25
        x = np.tanh(1.5 * (body + click)) / math.tanh(1.5)
    elif name == 'snare':
        n = int(0.55 * SR)
        t = np.arange(n) / SR
        tone = np.sin(2 * np.pi * 186 * t * (1 + 0.04 * np.exp(-t / 0.01))) * np.exp(-t / 0.065) + 0.5 * np.sin(2 * np.pi * 331 * t) * np.exp(-t / 0.04)
        wires = bpf(noise(rng, n), 1300, 9500) * np.exp(-t / 0.15) * (1 - np.exp(-t / 0.002))
        sizzle = hpf(noise(rng, n), 5500) * np.exp(-t / 0.07)
        x = 0.75 * tone + 0.85 * wires + 0.35 * sizzle
    elif name == 'rim':
        n = int(0.15 * SR)
        t = np.arange(n) / SR
        x = np.sin(2 * np.pi * 1720 * t) * np.exp(-t / 0.01) * 0.6 + bpf(noise(rng, n), 700, 3200) * np.exp(-t / 0.008) + np.sin(2 * np.pi * 510 * t) * np.exp(-t / 0.028) * 0.5
    elif name == 'clap':
        n = int(0.45 * SR)
        t = np.arange(n) / SR
        src = bpf(noise(rng, n), 900, 3000)
        env = np.zeros(n)
        for k, start in enumerate((0.0, 0.010, 0.021, 0.031)):
            env += np.where(t >= start, np.exp(-np.maximum(t - start, 0) / (0.005 if k < 3 else 0.12)), 0)
        x = src * env
    elif name in ('hat_c', 'hat_o', 'tick_hat'):
        n = int((0.6 if name == 'hat_o' else 0.2) * SR)
        t = np.arange(n) / SR
        metal = sum(np.sign(np.sin(2 * np.pi * f * 1.37 * t + rng.uniform(0, 6.28))) for f in (205.3, 304.4, 369.6, 522.7, 540.0, 800.0))
        x = hpf(0.5 * metal + 0.9 * noise(rng, n), 7200, 4)
        x = eq(x, ('peak', 10500, 1.2, 3.0))
        tau = {'hat_c': 0.028, 'hat_o': 0.2, 'tick_hat': 0.014}[name]
        x *= np.exp(-t / tau) * (1 - np.exp(-t / 0.0008))
    elif name == 'shaker':
        n = int(0.12 * SR)
        t = np.arange(n) / SR
        env = np.clip(t / 0.012, 0, 1) * np.exp(-np.maximum(t - 0.012, 0) / 0.035)
        x = bpf(noise(rng, n), 4500, 12000) * env
    elif name == 'tamb':
        n = int(0.35 * SR)
        t = np.arange(n) / SR
        x = np.zeros(n)
        for _ in range(14):
            f = rng.uniform(5200, 11500)
            x += np.sin(2 * np.pi * f * t + rng.uniform(0, 6.28)) * np.exp(-t / rng.uniform(0.05, 0.16))
        x = 0.12 * x + hpf(noise(rng, n), 6000) * np.exp(-t / 0.05) * 0.6
        x += np.roll(x, int(0.009 * SR)) * 0.5
    elif name == 'crash':
        n = int(3.2 * SR)
        t = np.arange(n) / SR
        x = np.zeros((n, 2))
        for ch in range(2):
            part = np.zeros(n)
            for _ in range(40):
                f = rng.uniform(2500, 12500)
                part += np.sin(2 * np.pi * f * t + rng.uniform(0, 6.28)) * np.exp(-t / rng.uniform(0.6, 1.6))
            x[:, ch] = hpf(0.04 * part + noise(rng, n) * 0.5, 380, 2)
        x *= (np.exp(-t / 0.95) * (1 - np.exp(-t / 0.002)))[:, None]
        x[: int(0.05 * SR)] *= 1.6
        return fade_out(x / np.max(np.abs(x)), 0.25)
    elif name.startswith('tom'):
        f0 = {'tom_hi': 196, 'tom_mid': 147, 'tom_lo': 110}[name]
        n = int(0.9 * SR)
        t = np.arange(n) / SR
        f = f0 * (1 + 0.45 * np.exp(-t / 0.045))
        x = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.26) + bpf(noise(rng, n), 500, 4000) * np.exp(-t / 0.012) * 0.4
    elif name in ('tick_hi', 'tick_lo'):
        n = int(0.08 * SR)
        t = np.arange(n) / SR
        f0 = 3150 if name == 'tick_hi' else 2350
        x = np.sin(2 * np.pi * f0 * t) * np.exp(-t / 0.009) + bpf(noise(rng, n), 2500, 8000) * np.exp(-t / 0.0025) * 0.8
    elif name == 'thump':
        n = int(0.4 * SR)
        t = np.arange(n) / SR
        f = 46 + 40 * np.exp(-t / 0.04)
        x = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.12) * (1 - np.exp(-t / 0.003))
        x = np.tanh(2.2 * x) / math.tanh(2.2)
    elif name == 'scratch':
        n = int(0.05 * SR)
        t = np.arange(n) / SR
        x = bpf(noise(rng, n), 1800, 6000) * np.exp(-t / 0.012)
    else:
        raise ValueError(name)
    return fade_out(x / np.max(np.abs(x)), 0.25)


def fade_out(x, portion=None, seconds=0.006):
    """音の終わりを切りっぱなしにすると「プツッ」と鳴るので、最後を滑らかにしぼる。"""
    m = len(x)
    k = min(m, int(m * portion) if portion else int(seconds * SR))
    if k > 1:
        ramp = 0.5 + 0.5 * np.cos(np.linspace(0, np.pi, k))
        x[-k:] *= ramp if x.ndim == 1 else ramp[:, None]
    return x


DRUM_CACHE = {}


def drum(name, variant):
    key = (name, variant % 4)
    if key not in DRUM_CACHE:
        DRUM_CACHE[key] = make_drum(name, variant % 4)
    return DRUM_CACHE[key]


DRUM_MIX = {
    # 名前: (音量, 定位, プレートへの送り, ルームへの送り)
    'kick': (0.9, 0.0, 0.0, 0.03),
    'snare': (1.2, 0.04, 0.13, 0.18),
    'rim': (1.1, 0.1, 0.06, 0.15),
    'clap': (0.6, -0.04, 0.16, 0.1),
    'hat_c': (0.42, 0.28, 0.0, 0.05),
    'hat_o': (0.3, 0.28, 0.02, 0.06),
    'shaker': (0.22, -0.35, 0.0, 0.08),
    'tamb': (0.24, 0.42, 0.04, 0.06),
    'crash': (0.26, -0.15, 0.03, 0.05),
    'tom_hi': (0.5, 0.3, 0.05, 0.2),
    'tom_mid': (0.5, 0.0, 0.05, 0.2),
    'tom_lo': (0.55, -0.3, 0.05, 0.2),
    'tick_hi': (0.13, 0.22, 0.0, 0.12),
    'tick_lo': (0.13, -0.22, 0.0, 0.12),
    'thump': (0.6, 0.0, 0.0, 0.0),
    'tick_hat': (0.12, 0.0, 0.0, 0.08),
    'scratch': (0.09, -0.55, 0.0, 0.08),
}


# ---------------------------------------------------------------- 楽譜

CHORDS = {
    # 名前: (ベースの根音, エレピの和音, ギターの和音, コードの音（音名）)
    'Fmaj7': (29, [57, 60, 64, 67], [53, 57, 60, 64], {5, 9, 0, 4}),
    'G': (31, [59, 62, 67, 69], [55, 59, 62, 67], {7, 11, 2}),
    'Em7': (28, [55, 59, 62, 64], [52, 55, 59, 62], {4, 7, 11, 2}),
    'Am7': (33, [60, 64, 67, 71], [57, 60, 64, 67], {9, 0, 4, 7}),
    'Dm7': (38, [53, 57, 60, 64], [50, 57, 60, 65], {2, 5, 9, 0}),
    'G7sus4': (31, [53, 57, 60, 62], [55, 60, 62, 65], {7, 0, 2, 5}),
    'G7': (31, [53, 59, 62, 64], [55, 59, 62, 65], {7, 11, 2, 5}),
    'Csus4': (36, [53, 55, 60, 62], [55, 60, 65, 67], {0, 5, 7}),
    'C': (36, [52, 55, 60, 62], [55, 60, 64, 67], {0, 4, 7}),
    'Cmaj7': (36, [52, 55, 59, 62], [48, 55, 59, 64], {0, 4, 7, 11}),
    'A7': (33, [55, 61, 64, 69], [57, 61, 64, 67], {9, 1, 4, 7}),
    'E7': (28, [56, 62, 64, 71], [52, 56, 59, 62], {4, 8, 11, 2}),
}

INTRO_CHORDS = [['Fmaj7'], ['Em7'], ['Dm7'], ['G7sus4', 'G']]
LOOP_CHORDS = [
    # A: フック
    ['Fmaj7'], ['G'], ['Em7'], ['Am7'], ['Fmaj7'], ['G'], ['Csus4', 'C'], ['C', 'A7'],
    # B: 上がっていく
    ['Dm7'], ['Em7'], ['Fmaj7'], ['G'], ['Dm7'], ['Em7'], ['Fmaj7'], ['G7sus4', 'G7'],
    # C: フック（全員）
    ['Fmaj7'], ['G'], ['Em7'], ['Am7'], ['Fmaj7'], ['G'], ['Csus4', 'C'], ['C', 'E7'],
    # D: ひと息つく
    ['Am7'], ['Em7'], ['Fmaj7'], ['Cmaj7'], ['Dm7'], ['Em7'], ['Fmaj7'], ['G7sus4', 'G'],
]

# (小節, 16分の位置, 16分の長さ, 音)
HOOK = [
    (0, 2, 2, 64), (0, 4, 2, 67), (0, 6, 4, 69), (0, 10, 2, 67), (0, 12, 2, 69), (0, 14, 6, 72),
    (1, 4, 2, 71), (1, 6, 2, 69), (1, 8, 4, 67),
    (2, 2, 2, 64), (2, 4, 2, 67), (2, 6, 4, 69), (2, 10, 2, 67), (2, 12, 2, 64), (2, 14, 2, 62),
    (3, 0, 6, 64), (3, 6, 2, 62), (3, 8, 6, 60),
    (4, 2, 2, 64), (4, 4, 2, 67), (4, 6, 4, 69), (4, 10, 2, 67), (4, 12, 2, 69), (4, 14, 6, 72),
    (5, 4, 2, 74), (5, 6, 2, 76), (5, 8, 4, 74), (5, 12, 2, 72), (5, 14, 2, 71),
    (6, 0, 8, 72), (6, 10, 2, 67), (6, 12, 4, 69),
    (7, 0, 10, 67),
]
HOOK_END_C = [(7, 0, 8, 67), (7, 10, 2, 68), (7, 12, 4, 71)]
RISE = [
    (0, 2, 2, 65), (0, 4, 2, 69), (0, 6, 8, 72),
    (1, 2, 2, 67), (1, 4, 2, 71), (1, 6, 8, 74),
    (2, 2, 2, 69), (2, 4, 2, 72), (2, 6, 6, 76), (2, 12, 2, 74), (2, 14, 2, 72),
    (3, 0, 8, 74),
    (4, 2, 2, 65), (4, 4, 2, 69), (4, 6, 8, 72),
    (5, 2, 2, 67), (5, 4, 2, 71), (5, 6, 8, 74),
    (6, 2, 2, 69), (6, 4, 2, 72), (6, 6, 4, 76), (6, 10, 2, 77), (6, 12, 4, 76),
    (7, 0, 4, 74), (7, 4, 4, 72), (7, 8, 6, 71),
]

BASS = {
    'A': [(0, 3, 'R', 1.0), (3, 1, 'R', 0.55), (4, 2, '8', 0.85), (6, 2, 'R', 0.75), (8, 2, '5', 0.9), (10, 2, '8', 0.7), (12, 2, 'R', 0.85), (14, 2, 'A', 0.8)],
    'B': [(0, 2, 'R', 1.0), (2, 2, 'R', 0.65), (4, 2, 'R', 0.85), (6, 2, 'R', 0.65), (8, 2, '5', 0.9), (10, 2, 'R', 0.65), (12, 2, '8', 0.85), (14, 2, 'A', 0.75)],
    'C': [(0, 2, 'R', 1.0), (2, 2, '8', 0.8), (4, 2, 'R', 0.9), (6, 2, '8', 0.8), (8, 2, 'R', 0.95), (10, 2, '8', 0.8), (12, 1, 'R', 0.8), (13, 1, '5', 0.7), (14, 2, 'A', 0.85)],
    'D': [(0, 3, 'R', 1.0), (6, 2, '5', 0.8), (7, 1, '8', 0.6), (10, 2, 'R', 0.85), (13, 1, 'R', 0.6), (14, 2, 'A', 0.8)],
}

RIFF = [
    [(0, 1, 0, 0.9), (2, 1, 1, 0.7), (3, 1, 0, 0.5), (6, 2, 2, 0.85), (8, 1, 3, 0.75), (10, 1, 2, 0.7), (11, 1, 1, 0.55), (14, 2, 0, 0.8)],
    [(0, 1, 0, 0.9), (3, 1, 1, 0.6), (4, 2, 2, 0.8), (7, 1, 3, 0.6), (8, 2, 2, 0.8), (11, 1, 1, 0.6), (12, 2, 0, 0.85)],
]

CUT_ACCENTS = {4, 7, 12, 14}


def chord_at(chs, step):
    return chs[0] if len(chs) == 1 or step < 8 else chs[1]


def chords_of(kind, idx):
    return INTRO_CHORDS[idx] if kind == 'intro' else LOOP_CHORDS[idx]


def next_chord(kind, idx):
    if kind == 'intro':
        return INTRO_CHORDS[idx + 1][0] if idx < 3 else LOOP_CHORDS[0][0]
    return LOOP_CHORDS[(idx + 1) % LOOP_BARS][0]


def harmony_below(m, chord):
    pcs = CHORDS[chord][3]
    for p in range(m - 3, m - 10, -1):
        if p % 12 in pcs:
            return p
    return m - 5


def bar_events(kind, idx):
    """1小節ぶんの音符。時間は小節の頭から測った秒。"""
    if kind == 'intro' and idx == 3:
        return bar_events('loop', LOOP_BARS - 1)
    rng = rng_of(kind, idx)
    chs = chords_of(kind, idx)
    sec = 'I' if kind == 'intro' else 'ABCD'[idx // 8]
    b = idx % 8 if kind == 'loop' else idx
    ev = []

    def add(inst, step, dur=0.0, midi=0, vel=1.0, jitter=0.0, **opt):
        t = step_time(step) + (rng.normal(0, jitter) if jitter else 0.0)
        ev.append((inst, t, dur * STEP, midi, float(np.clip(vel * rng.uniform(0.94, 1.04), 0.05, 1.0)), opt))

    def hit(name, steps_vels):
        for step, vel in steps_vels:
            add(name, step, vel=vel, var=int(step + idx))

    # ---- 太鼓
    if sec == 'I':
        if idx >= 1:
            hit('shaker', [(s, (0.55, 0.25, 0.38, 0.25)[s % 4] * (0.6 if idx == 1 else 0.85)) for s in range(16)])
        if idx == 2:
            hit('hat_c', [(s, 0.35 if s % 4 else 0.25) for s in range(0, 16, 2)])
            hit('kick', [(0, 0.6), (8, 0.55)])
    elif sec == 'A':
        hit('kick', [(0, 1.0), (6, 0.72), (8, 0.95), (14 if b % 2 == 0 else 11, 0.62)])
        hit('snare', [(4, 0.95), (12, 1.0), (7, 0.18), (15, 0.15)])
        hats = [(s, 0.72 if s % 4 == 2 else 0.5) for s in range(0, 16, 2)]
        if b % 2 == 1:
            hats = [h for h in hats if h[0] != 14]
            hit('hat_o', [(14, 0.55)])
        hit('hat_c', hats + [(5, 0.28), (13, 0.28)])
        hit('shaker', [(s, (0.5, 0.22, 0.35, 0.22)[s % 4]) for s in range(16)])
        if b == 0:
            hit('crash', [(0, 0.85)])
    elif sec == 'B':
        if b < 7:
            hit('kick', [(0, 0.95), (8, 0.85), (10, 0.55)])
        else:
            hit('kick', [(0, 0.95), (4, 0.8), (8, 0.85), (12, 0.85)])
        if b < 6:
            hit('rim', [(4, 0.8), (12, 0.85), (10, 0.3)])
            hit('hat_c', [(s, (0.55, 0.25, 0.4, 0.25)[s % 4] * (0.75 + 0.05 * b)) for s in range(16)])
        elif b == 6:
            hit('snare', [(s, 0.25 + 0.035 * s) for s in range(0, 16, 2)])
            hit('hat_c', [(s, 0.45) for s in range(0, 16, 2)])
        else:
            hit('snare', [(s, 0.45 + 0.035 * s) for s in range(16)])
        if b == 0:
            hit('crash', [(0, 0.45)])
    elif sec == 'C':
        hit('kick', [(0, 1.0), (4, 0.9), (8, 0.95), (12, 0.9)])
        snare = [(4, 1.0), (12, 1.0)]
        if b == 7:
            snare += [(13, 0.55), (14, 0.7), (15, 0.85)]
        hit('snare', snare)
        hit('clap', [(4, 0.85), (12, 0.9)])
        hit('hat_o', [(s, 0.6) for s in (2, 6, 10, 14)])
        hit('hat_c', [(s, 0.3) for s in (1, 3, 5, 7, 9, 11, 13, 15)])
        hit('tamb', [(s, (0.3, 0.2, 0.55, 0.2)[s % 4]) for s in range(16)])
        if b in (0, 4):
            hit('crash', [(0, 0.95)])
    else:  # D
        if b < 7:
            hit('kick', [(0, 1.0), (10, 0.8)] + ([(7, 0.6)] if b % 2 else []))
            hit('snare', [(8, 0.95), (14, 0.18)])
            hit('rim', [(4, 0.35), (12, 0.3)])
            hat_steps = range(16) if b >= 4 else range(0, 16, 2)
            hit('hat_c', [(s, 0.55 if s % 4 == 0 else 0.35) for s in hat_steps])
            hit('shaker', [(s, (0.45, 0.2, 0.32, 0.2)[s % 4]) for s in range(16)])
            if b == 0:
                hit('crash', [(0, 0.6)])
        else:
            hit('kick', [(0, 1.0), (8, 0.8)])
            hit('snare', [(4, 0.9), (14, 0.75), (15, 0.95)])
            hit('hat_c', [(0, 0.5), (2, 0.4), (4, 0.5), (6, 0.4)])
            hit('tom_hi', [(8, 0.85), (9, 0.7)])
            hit('tom_mid', [(10, 0.85), (11, 0.7)])
            hit('tom_lo', [(12, 0.95), (13, 0.75)])
            add('revcym', 0, vel=0.5)

    # ---- ベース
    if sec != 'I' or idx >= 2:
        pattern = BASS[sec] if sec != 'I' else [(0, 14, 'R', 0.7), (14, 2, 'A', 0.6)]
        for step, length, sym, vel in pattern:
            chord = chord_at(chs, step)
            root = CHORDS[chord][0]
            if sym == 'R':
                m = root
            elif sym == '8':
                m = root + 12
            elif sym == '5':
                m = root + 7
            else:
                target = chs[1] if (len(chs) == 2 and step < 8) else next_chord(kind, idx)
                nr = CHORDS[target][0]
                while nr - root > 6:
                    nr -= 12
                while root - nr > 6:
                    nr += 12
                m = root + 7 if nr == root else (nr - 1 if nr > root else nr + 1)
            held = length * (0.7 if length == 1 else 0.88)
            add('bass', step, held, m, vel, jitter=0.002)

    # ---- エレピ
    def ep_chord(step, length, vel, chord=None):
        chord = chord or chord_at(chs, step)
        for k, m in enumerate(CHORDS[chord][1]):
            add('ep', step, length, m, vel * (0.92 + 0.04 * k), jitter=0.003, roll=k * 0.004)

    if sec == 'I':
        ep_chord(0, 15, 0.62)
        ep_chord(10, 6, 0.4)
    elif sec == 'A':
        for step, length, vel in ((0, 5, 0.7), (6, 2, 0.45), (10, 5, 0.62)):
            ep_chord(step, length, vel)
        if b == 7:
            for step, m in ((12, 72), (13, 74), (14, 76)):
                add('ep', step, 1.5, m, 0.5, jitter=0.002)
    elif sec == 'B':
        ep_chord(0, 15, 0.56)
        if len(chs) == 2:
            ep_chord(8, 7, 0.5)
        if b == 3:
            for step, m in ((8, 67), (9, 69), (10, 71), (11, 74), (12, 71), (14, 74)):
                add('ep', step, 1.6, m, 0.55, jitter=0.002)
    elif sec == 'C':
        for step, length, vel in ((0, 3, 0.68), (3, 2, 0.5), (6, 2, 0.62), (10, 3, 0.66), (14, 2, 0.55)):
            ep_chord(step, length, vel)
    else:
        if b < 7:
            for step, length, vel in ((0, 3, 0.65), (3, 3, 0.52), (6, 4, 0.6), (12, 2, 0.5)):
                ep_chord(step, length, vel)
            if b in (3, 5):
                tones = sorted(CHORDS[chs[0]][1])
                for k, step in enumerate((10, 11, 12, 13, 14)):
                    add('ep', step, 1.4, tones[k % 4] + (12 if k >= 4 else 0), 0.45, jitter=0.002)
        else:
            ep_chord(0, 7, 0.66)
            ep_chord(8, 7, 0.7)

    # ---- ギター
    def strum(inst, step, vel, ghost, down):
        chord = chord_at(chs, step)
        voicing = CHORDS[chord][2]
        order = voicing if down else voicing[::-1]
        for k, m in enumerate(order):
            add(inst, step, 0, m, vel * (1 - 0.06 * k), jitter=0.0015, roll=k * 0.0065, ghost=ghost)
        if ghost:
            add('scratch', step, vel=vel * 2.0, var=int(step))

    if sec in ('A', 'C'):
        for s in range(16):
            if s == 6:
                continue
            acc = s in CUT_ACCENTS
            strum('gtr_l', s, 0.85 if acc else (0.42 if s % 2 == 0 else 0.32), not acc, s % 2 == 0)
        if sec == 'C':
            for s in (2, 6, 10, 14):
                strum('gtr_r', s, 0.7, False, True)
    elif sec == 'B':
        for s in (4, 12):
            strum('gtr_l', s, 0.6, False, True)
        strum('gtr_l', 15, 0.3, True, False)
    elif sec == 'D':
        for s in (6, 14):
            strum('gtr_l', s, 0.5, False, True)
        if b < 7:
            for step, length, tone_i, vel in RIFF[b % 2]:
                chord = chord_at(chs, step)
                tones = sorted(CHORDS[chord][2])
                add('riff', step, length, tones[tone_i], vel * 0.9, jitter=0.002)

    # ---- メロディー
    def melody(notes, inst='lead', with_harmony=False):
        for bar, step, length, m in notes:
            if bar != b:
                continue
            add(inst, step, length, m, 0.85, jitter=0.002)
            if with_harmony:
                chord = chord_at(chs, step)
                if not (bar == 7 and step >= 8):
                    add('harm', step, length, harmony_below(m, chord), 0.6, jitter=0.002)
                add('pluck', step, length, m - 12, 0.7, jitter=0.002)

    if sec == 'A':
        melody(HOOK)
    elif sec == 'B':
        melody(RISE)
    elif sec == 'C':
        melody([n for n in HOOK if n[0] != 7] + HOOK_END_C, with_harmony=True)

    # ---- パッドと効果音
    pad_vel = {'I': 0.35 if idx < 3 else 0, 'A': 0, 'B': 0.4, 'C': 0.55, 'D': 0.38}[sec]
    if pad_vel:
        for k, chord in enumerate(chs):
            add('pad', 8 * k, 16 / len(chs), 0, pad_vel, chord=chord)
    if sec == 'B' and b == 6:
        add('riser', 0, 32, 0, 0.7)
    return ev


def streak_events(bar):
    ev = []
    for s in range(16):
        vel = (0.35, 0.22, 0.75, 0.25)[s % 4]
        ev.append(('tamb', step_time(s), 0, 0, vel, {'var': s + bar}))
    for s in (4, 12):
        ev.append(('clap', step_time(s), 0, 0, 0.75, {'var': s}))
    ev.append(('clap', step_time(15), 0, 0, 0.35, {'var': 3}))
    for s in range(1, 16, 2):
        ev.append(('tick_hat', step_time(s), 0, 0, 0.5, {'var': s}))
    return ev


def urgent_events(bar):
    ev = []
    for s in range(0, 16, 2):
        ev.append(('tick_hi' if s % 4 == 0 else 'tick_lo', step_time(s), 0, 0, 0.8 if s % 8 == 0 else 0.6, {'var': s}))
    for s, vel in ((0, 1.0), (3, 0.6), (8, 0.95), (11, 0.55)):
        ev.append(('thump', step_time(s), 0, 0, vel, {'var': s}))
    return ev


# ---------------------------------------------------------------- 演奏（音符を音に）


def render_events(events, n):
    """(楽器, 秒, 長さ, 音, 強さ, 追加) の並びから、楽器ごとのステレオ音を作る。"""
    stems = {}

    def stem(name):
        if name not in stems:
            stems[name] = np.zeros((n, 2))
        return stems[name]

    events = sorted(events, key=lambda e: e[1])
    last_lead = {}
    for inst, t, dur, midi, vel, opt in events:
        t = max(0.0, t + opt.get('roll', 0.0))
        if inst in DRUM_MIX:
            gain, pan = DRUM_MIX[inst][:2]
            place(stem(inst), drum(inst, opt.get('var', 0)), t, gain * vel ** 1.3, pan)
        elif inst == 'revcym':
            x = drum('crash', 3)[: int(BAR * SR)][::-1]
            x = x * (np.linspace(0, 1, len(x)) ** 2)[:, None]
            place(stem('fx'), x, t, 0.32 * vel)
        elif inst == 'riser':
            m = int(dur * SR)
            tt = np.arange(m) / SR
            rng = rng_of('riser', round(t, 3))
            x = np.zeros((m, 2))
            cut = 350 * (8000 / 350) ** (tt / (dur)) ** 1.6
            for ch in range(2):
                x[:, ch] = svf(rng.standard_normal(m), cut, 1.6, 1)
            x *= ((tt / dur) ** 2.2)[:, None]
            place(stem('fx'), fade_out(x, seconds=0.012), t, 0.11 * vel)
        elif inst == 'bass':
            key = seed_of('bass', midi, round(dur, 3))
            y = string_note(midi, vel, dur, key, t60=2.0, t60_rel=0.05, s=0.48, bright=0.32, pick=0.2, tail=0.15)
            f = hz(midi)
            tt = np.arange(len(y)) / SR
            sub = np.sin(2 * np.pi * f * tt) * np.exp(-tt / 1.2) * np.where(tt < dur, 1.0, np.exp(-np.maximum(tt - dur, 0) / 0.03))
            y = y / (np.max(np.abs(y)) + 1e-9) + 0.32 * sub
            place(stem('bass'), fade_out(y), t, vel, 0.0)
        elif inst == 'ep':
            place(stem('ep'), ep_note(midi, vel, dur), t, 1.0, 0.0)
        elif inst in ('gtr_l', 'gtr_r'):
            ghost = opt.get('ghost', False)
            key = seed_of(inst, midi, ghost, round(vel, 2))
            if ghost:
                y = string_note(midi, vel, 0.025, key, t60=0.09, t60_rel=0.02, s=0.45, bright=0.35, pick=0.12, tail=0.05)
            else:
                y = string_note(midi, vel, 0.095, key, t60=1.2, t60_rel=0.035, s=0.28, bright=0.6, pick=0.13, tail=0.08)
            place(stem(inst), y, t, 0.5, -0.55 if inst == 'gtr_l' else 0.55)
        elif inst == 'riff':
            key = seed_of('riff', midi)
            y = string_note(midi, vel, dur * 0.85, key, t60=0.5, t60_rel=0.04, s=0.3, bright=0.55, pick=0.16, tail=0.1)
            place(stem('riff'), y, t, 0.6, 0.2)
        elif inst in ('lead', 'harm'):
            prev = last_lead.get(inst)
            glide = prev[1] if prev and abs(prev[0] - t) < 0.02 else None
            last_lead[inst] = (t + dur, midi)
            tone = 1.0 if inst == 'lead' else 0.7
            for detune, pan in ((7, -0.22), (-7, 0.22)) if inst == 'lead' else ((5, 0.35), (-5, 0.55)):
                place(stem(inst), lead_voice(midi, vel, dur, detune, glide, tone), t, 0.5, pan)
        elif inst == 'pluck':
            place(stem('pluck'), pluck_note(midi, vel, dur), t, 0.5, -0.3)
        elif inst == 'pad':
            chord = opt['chord']
            place(stem('pad'), pad_note(CHORDS[chord][1], vel, dur, chord), t, 1.0)
        else:
            raise ValueError(inst)
    return stems


def song_events(passes):
    events = []
    for g in range(INTRO_BARS):
        for e in bar_events('intro', g):
            events.append((e[0], g * BAR + e[1], *e[2:]))
    for p in range(passes):
        for idx in range(LOOP_BARS):
            start = L0 + p * P + idx * BAR
            for e in bar_events('loop', idx):
                events.append((e[0], start + e[1], *e[2:]))
    return events


# ---------------------------------------------------------------- ミックス


def kweight(x):
    x = signal.sosfilt(biquad('highshelf', 1500, 0.707, 4.0), x, axis=0)
    return signal.sosfilt(signal.butter(2, 38, 'highpass', fs=SR, output='sos'), x, axis=0)


def loudness(x):
    y = kweight(x)
    block, hop = int(0.4 * SR), int(0.1 * SR)
    power = (y ** 2).sum(axis=1)
    c = np.concatenate([[0.0], np.cumsum(power)])
    starts = np.arange(0, len(power) - block, hop)
    ms = (c[starts + block] - c[starts]) / block
    lk = -0.691 + 10 * np.log10(ms + 1e-12)
    ms = ms[lk > -70]
    if len(ms) == 0:
        return -120.0
    rel = -0.691 + 10 * np.log10(ms.mean()) - 10
    ms = ms[-0.691 + 10 * np.log10(ms) > rel]
    return float(-0.691 + 10 * np.log10(ms.mean()))


def stereo_chorus(x, mix, depth_ms=2.5, base_ms=12):
    out = x.copy()
    for ch in range(2):
        out[:, ch] += mix * mod_delay(x[:, ch].copy(), base_ms * SR / 1000, depth_ms * SR / 1000, CHORUS_HZ, ch * math.pi / 2)
    return out / (1 + mix * 0.5)


def bus_comp(x, thr, ratio, att, rel, knee=6.0, rms_ms=0.0):
    det = np.max(np.abs(x), axis=1)
    if rms_ms:
        det = np.sqrt(follow(det ** 2, rms_ms / 1000, rms_ms / 1000))
    g = comp_gain(det, thr, ratio, att, rel, knee)
    return x * g[:, None]


def make_ir(rt60, length, predelay, seed, hf_rt):
    rng = np.random.default_rng(seed)
    n = int(length * SR)
    t = np.arange(n) / SR
    ir = np.zeros((n, 2))
    for ch in range(2):
        lo = lpf(rng.standard_normal(n), 2500, 2) * np.exp(-6.91 * t / rt60)
        hi = hpf(rng.standard_normal(n), 2500, 2) * np.exp(-6.91 * t / hf_rt)
        ir[:, ch] = lo + 0.8 * hi
    ir *= np.clip(t / 0.012, 0, 1)[:, None]
    for k in range(10):
        tap = int((0.006 + rng.uniform(0, 0.05)) * SR)
        g = rng.uniform(0.2, 0.55) * math.exp(-k * 0.15)
        ir[tap, k % 2] += g * 8
    pre = int(predelay * SR)
    ir = np.concatenate([np.zeros((pre, 2)), ir])
    return ir / np.sqrt((ir ** 2).sum() / 2)


def reverb(x, ir, low_cut=220):
    wet = np.zeros_like(x)
    src = hpf(x, low_cut, 2)
    for ch in range(2):
        wet[:, ch] = signal.fftconvolve(src[:, ch], ir[:, ch])[: len(x)]
    return wet


TARGETS = {
    # グループ: 目標の大きさ（ゲート付きラウドネス、dB）
    'drums': -17.5,
    'bass': -19.5,
    'ep': -21.5,
    'guitar': -23.5,
    'lead': -20.5,
    'harm': -29.0,
    'pluck': -28.0,
    'riff': -24.0,
    'pad': -28.0,
    'fx': -30.0,
}

SENDS = {
    # グループ: (プレート, ルーム)
    'ep': (0.15, 0.0), 'lead': (0.2, 0.0), 'harm': (0.25, 0.0), 'pluck': (0.18, 0.05), 'pad': (0.3, 0.0),
    'guitar': (0.0, 0.13), 'riff': (0.08, 0.1), 'fx': (0.15, 0.0),
}


def process_group(name, stems, kick_env):
    if name == 'drums':
        x = sum(stems[k] for k in stems if k in DRUM_MIX)
        x = eq(x, ('peak', 320, 1.0, -1.5), ('highshelf', 9000, 0.7, 1.0))
        return bus_comp(x, -16, 2.5, 0.008, 0.12)
    if name == 'bass':
        x = np.tanh(1.8 * stems['bass']) / math.tanh(1.8)
        x = lpf(x, 3200, 2)
        x = eq(x, ('peak', 750, 1.0, 3.0), ('lowshelf', 70, 0.7, 1.5))
        x = hpf(x, 32, 2)
        x = bus_comp(x, -18, 4, 0.004, 0.09)
        return x * (1 - 0.3 * kick_env)[:, None]
    if name == 'ep':
        x = stems['ep']
        t = np.arange(len(x)) / SR
        lfo = np.sin(2 * np.pi * TREMOLO_HZ * t)
        x = x * np.stack([1 + 0.22 * lfo, 1 - 0.22 * lfo], axis=1)
        x = hpf(x, 95, 2)
        x = eq(x, ('peak', 320, 0.9, -2.0), ('peak', 2200, 1.0, -1.5), ('highshelf', 6000, 0.7, 1.5))
        return stereo_chorus(x, 0.35)
    if name == 'guitar':
        x = sum(stems.get(k, 0) for k in ('gtr_l', 'gtr_r'))
        x = np.tanh(1.6 * x) / math.tanh(1.6)
        x = hpf(x, 150, 2)
        x = eq(x, ('peak', 3600, 1.2, 2.5), ('peak', 2000, 1.5, -2.0))
        x = lpf(x, 7500, 2)
        x = bus_comp(x, -24, 3, 0.002, 0.06)
        return stereo_chorus(x, 0.25, 1.5, 8)
    if name == 'riff':
        x = np.tanh(1.8 * stems['riff']) / math.tanh(1.8)
        x = hpf(x, 120, 2)
        x = eq(x, ('peak', 3200, 1.0, 2.0))
        return lpf(x, 6500, 2)
    if name in ('lead', 'harm', 'pluck'):
        x = hpf(stems[name], 180, 2)
        x = eq(x, ('peak', 2200, 1.0, -2.0))
        if name == 'lead':
            dl, dr = pingpong(x[:, 0].copy(), x[:, 1].copy(), int(3 * STEP * SR), 0.32, 0.55)
            x = x + 0.2 * np.stack([dl, dr], axis=1)
        return x
    if name == 'pad':
        x = hpf(stems['pad'], 200, 2)
        x = stereo_chorus(x, 0.4, 3.0, 14)
        return x * (1 - 0.55 * kick_env)[:, None]
    if name == 'fx':
        return hpf(stems['fx'], 300, 2)
    raise ValueError(name)


GROUP_OF = {k: 'drums' for k in DRUM_MIX}
GROUP_OF.update({'bass': 'bass', 'ep': 'ep', 'gtr_l': 'guitar', 'gtr_r': 'guitar', 'riff': 'riff', 'lead': 'lead',
                 'harm': 'harm', 'pluck': 'pluck', 'pad': 'pad', 'fx': 'fx'})


def kick_envelope(stems, n):
    if 'kick' not in stems:
        return np.zeros(n)
    env = follow(np.abs(stems['kick']).max(axis=1), 0.002, 0.11)
    return env / (env.max() + 1e-9)


def mix(stems, n, gains=None, measure_slice=None):
    kick_env = kick_envelope(stems, n)
    groups = sorted({GROUP_OF[k] for k in stems})
    processed = {g: process_group(g, stems, kick_env) for g in groups}
    if gains is None:
        gains = {}
        for g, x in processed.items():
            seg = x[measure_slice] if measure_slice else x
            gains[g] = 10 ** ((TARGETS[g] - loudness(seg)) / 20)
    plate_in = np.zeros((n, 2))
    room_in = np.zeros((n, 2))
    for name, x in stems.items():
        g = gains[GROUP_OF[name]]
        if name in DRUM_MIX:
            plate, room = DRUM_MIX[name][2:]
            plate_in += x * g * plate
            room_in += x * g * room
    for g, x in processed.items():
        sends = SENDS.get(g)
        if sends:
            plate_in += x * gains[g] * sends[0]
            room_in += x * gains[g] * sends[1]
    out = sum(x * gains[g] for g, x in processed.items())
    out = out + 0.55 * reverb(plate_in, PLATE) + 0.5 * reverb(room_in, ROOM, 180)
    return out, gains


def master(x, gain):
    x = hpf(x * gain, 28, 2)
    x = bus_comp(x, -14, 1.8, 0.012, 0.18, 8, 8)
    x = eq(x, ('peak', 2300, 0.9, -1.2), ('highshelf', 10000, 0.7, 1.2), ('peak', 250, 0.8, -0.8))
    return x


def limit(x, ceiling_db=-1.3):
    ceiling = 10 ** (ceiling_db / 20)
    g = limiter_gain(np.max(np.abs(x), axis=1), ceiling, int(0.003 * SR), 0.08)
    return np.clip(x * g[:, None], -ceiling, ceiling)


PLATE = make_ir(1.7, 3.2, 0.022, 11, 0.8)
ROOM = make_ir(0.7, 1.4, 0.008, 12, 0.35)


def periodic_segment(x, start, length):
    return x[int(round(start * SR)): int(round((start + length) * SR))]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--wav', type=Path, help='確認用の WAV とスペクトログラムを書き出すフォルダー')
    ap.add_argument('--out', type=Path, default=OUT)
    args = ap.parse_args()

    total = L0 + 2 * P + 2 * BAR + 3.5
    n = int(total * SR)
    print('演奏中…')
    events = [e for e in song_events(3) if e[1] < total]
    stems = render_events(events, n)
    meas = slice(int((L0 + P) * SR), int((L0 + 2 * P) * SR))
    print('ミックス中…')
    out, gains = mix(stems, n, measure_slice=meas)
    loud = loudness(master(out, 1.0)[meas])
    mgain = 10 ** ((-14.5 - loud) / 20)
    mastered = limit(master(out, mgain))
    final_loud = loudness(mastered[meas])

    # 継ぎ目の確認: 2周目の頭と3周目の頭は、同じ音になっているはず。
    a = mastered[int((L0 + P) * SR): int((L0 + P + GUARD) * SR)]
    b = mastered[int((L0 + 2 * P) * SR): int((L0 + 2 * P + GUARD) * SR)]
    seam_err = float(np.max(np.abs(a - b)))

    # イントロの最後の小節は、ループ最後の小節と同じ音符。残響だけ違うので1小節かけて混ぜる。
    intro = mastered[: int(L0 * SR)].copy()
    tail = mastered[int((L0 + P - BAR) * SR): int((L0 + P) * SR)]
    w = np.linspace(0, 1, len(tail))[:, None] ** 0.8
    intro[-len(tail):] = intro[-len(tail):] * (1 - w) + tail * w
    body = mastered[int((L0 + P) * SR): int((L0 + 2 * P + GUARD) * SR)]
    main_part = np.concatenate([intro, body])

    # 重ねる音（ノーミス・残り時間）
    def layer(gen, bars, target):
        reps = 5
        m = int((reps * bars * BAR + 3) * SR)
        ev = []
        for r in range(reps * bars):
            for e in gen(r % bars):
                ev.append((e[0], r * BAR + e[1], *e[2:]))
        st = render_events(ev, m)
        lx, _ = mix(st, m, gains=gains)
        lx = master(lx, mgain)
        start = 2 * bars * BAR - GUARD
        seg = periodic_segment(lx, start, bars * BAR + 2 * GUARD)
        g = 10 ** ((final_loud + target - loudness(seg)) / 20)
        return np.clip(seg * g, -0.89, 0.89)

    streak = layer(streak_events, STREAK_BARS, -9.0)
    urgent = layer(urgent_events, URGENT_BARS, -8.0)
    full = np.concatenate([main_part, streak, urgent]).astype(np.float32)

    s0 = len(main_part) / SR
    u0 = s0 + len(streak) / SR
    layout = {
        'url': 'audio/' + args.out.name,
        'duration': round(len(full) / SR, 3),
        'bpm': BPM,
        'bar': BAR,
        'loop': [L0 + GUARD / 2, L0 + P + GUARD / 2],
        'streak': [round(s0 + GUARD, 3), round(s0 + GUARD + STREAK_BARS * BAR, 3)],
        'urgent': [round(u0 + GUARD, 3), round(u0 + GUARD + URGENT_BARS * BAR, 3)],
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    sf.write(args.out, full, SR, format='MP3', subtype='MPEG_LAYER_III', bitrate_mode='VARIABLE', compression_level=0.35)

    report = {
        'layout': layout,
        'group_gains_db': {k: round(20 * math.log10(v), 2) for k, v in gains.items()},
        'loudness_lufs': round(final_loud, 2),
        'peak_dbfs': round(20 * math.log10(np.max(np.abs(full))), 2),
        'seam_error_dbfs': round(20 * math.log10(seam_err + 1e-12), 1),
        'mp3_bytes': args.out.stat().st_size,
    }
    if args.wav:
        args.wav.mkdir(parents=True, exist_ok=True)
        sf.write(args.wav / 'kotoba-beam.wav', full, SR, subtype='FLOAT')
        import matplotlib
        matplotlib.use('Agg')
        import matplotlib.pyplot as plt
        mono = full.mean(axis=1)
        f, t, s = signal.spectrogram(mono, SR, nperseg=2048, noverlap=1024)
        plt.figure(figsize=(16, 6))
        plt.pcolormesh(t, f, 10 * np.log10(s + 1e-12), shading='auto', vmin=-120, vmax=-30, cmap='magma')
        plt.yscale('symlog', linthresh=200)
        plt.ylim(30, 20000)
        for x_ in (L0, L0 + 16, L0 + 32, L0 + 48, L0 + P, s0, u0):
            plt.axvline(x_, color='cyan', lw=0.6)
        plt.tight_layout()
        plt.savefig(args.wav / 'spectrogram.png', dpi=80)
        report['stem_loudness'] = {g: round(loudness(stems[g][meas]), 1) for g in stems}
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
