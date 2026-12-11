import { useEffect, useRef, useState } from 'react';
import { ShieldOff } from 'lucide-react';

interface StartScreenProps {
  onEnter: () => void;
  appTitle?: string;
}

export function StartScreen({
  onEnter,
  appTitle = 'Securly Link Inspector',
}: StartScreenProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const [fadingOut, setFadingOut] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const soundPlayedRef = useRef(false);
  const onEnterRef = useRef(onEnter);
  onEnterRef.current = onEnter;

  useEffect(() => {
    const audio = new Audio('/assets/anvil_land.mp3');
    audio.preload = 'auto';
    audio.volume = 0.95;
    audioRef.current = audio;

    const tryPlayAnvilSound = () => {
      if (soundPlayedRef.current || !audioRef.current) return;
      audioRef.current.currentTime = 0;
      const playPromise = audioRef.current.play();
      if (playPromise && typeof playPromise.then === 'function') {
        playPromise
          .then(() => {
            soundPlayedRef.current = true;
          })
          .catch(() => {
            // Browser blocked ungestured autoplay; unlock listener below handles gesture if user taps
          });
      } else {
        soundPlayedRef.current = true;
      }
    };

    // Prime audio silently on any early pointer/key gesture before impact so impact sound plays unblocked
    let impactReached = false;
    const unlockOnGesture = () => {
      if (!audioRef.current || soundPlayedRef.current) return;
      if (impactReached) {
        tryPlayAnvilSound();
        return;
      }
      const el = audioRef.current;
      const prevVol = el.volume;
      el.volume = 0;
      el.play()
        .then(() => {
          el.pause();
          el.currentTime = 0;
          el.volume = prevVol;
        })
        .catch(() => {
          el.volume = prevVol;
        });
    };

    window.addEventListener('pointerdown', unlockOnGesture, { once: true, passive: true });
    window.addEventListener('keydown', unlockOnGesture, { once: true });

    // Trigger Minecraft Anvil Land sound right at impact frame (~780ms into the 1.15s drop)
    const impactTimer = setTimeout(() => {
      impactReached = true;
      tryPlayAnvilSound();
    }, 780);

    // Fade out cleanly after the impact sound (0.76s) and shockwave settle (~1.68s)
    const fadeTimer = setTimeout(() => {
      setFadingOut(true);
    }, 1680);

    // Jump straight to the main page right after the anvil sequence completes
    const enterTimer = setTimeout(() => {
      onEnterRef.current();
    }, 1960);

    return () => {
      clearTimeout(impactTimer);
      clearTimeout(fadeTimer);
      clearTimeout(enterTimer);
      window.removeEventListener('pointerdown', unlockOnGesture);
      window.removeEventListener('keydown', unlockOnGesture);
      audio.pause();
      audioRef.current = null;
    };
  }, []);

  return (
    <div
      className={`relative flex min-h-screen w-full flex-col items-center justify-center overflow-hidden bg-slate-950 text-slate-100 select-none transition-opacity duration-300 ${
        fadingOut ? 'opacity-0' : 'opacity-100'
      }`}
    >
      {/* Subtle blueprint grid & radial spotlight */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-20"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(148,163,184,0.12) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.12) 1px, transparent 1px)',
          backgroundSize: '48px 48px',
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(circle at 50% 45%, rgba(37, 99, 235, 0.16) 0%, rgba(15, 23, 42, 0.72) 48%, rgba(2, 6, 23, 0.98) 82%)',
        }}
      />

      {/* Main Anvil Impact Stage */}
      <main className="relative z-10 mx-auto flex w-full max-w-4xl flex-col items-center justify-center px-6">
        <div className="anim-stage-shake relative flex h-[320px] w-full max-w-[560px] flex-col items-center justify-end">
          {/* Falling Anvil Sprite (background removed) */}
          <div className="anim-anvil-fall pointer-events-none relative z-20 -mb-6">
            <img
              src="/assets/anvil_sprite.png"
              alt="Falling anvil"
              referrerPolicy="no-referrer"
              className="h-[196px] w-[210px] object-contain drop-shadow-[0_22px_28px_rgba(0,0,0,0.8)]"
            />
          </div>

          {/* Securly Picture Being Squashed Underneath */}
          <div className="anim-securly-crush relative z-10 flex h-[152px] w-[152px] items-center justify-center">
            {!imgFailed ? (
              <img
                src="/assets/aistudio/image_83cbde94.png"
                alt="Securly logo shield getting flattened by an anvil"
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className="h-36 w-36 object-contain"
              />
            ) : (
              <div className="flex h-32 w-32 items-center justify-center rounded-2xl border border-blue-500/40 bg-blue-600/20 text-blue-400">
                <ShieldOff className="h-16 w-16" aria-hidden="true" />
              </div>
            )}
          </div>

          {/* Flying Sparks & Dust Clouds at Impact Point */}
          <div className="pointer-events-none absolute bottom-10 left-1/2 z-30 -translate-x-1/2">
            <span className="anim-spark-lt absolute block h-2.5 w-6 rounded-full bg-amber-300 shadow-[0_0_12px_#fbbf24]" />
            <span className="anim-spark-rt absolute block h-2.5 w-6 rounded-full bg-amber-300 shadow-[0_0_12px_#fbbf24]" />
            <span className="anim-spark-ll absolute block h-2 w-4 rounded-full bg-sky-400 shadow-[0_0_10px_#38bdf8]" />
            <span className="anim-spark-rl absolute block h-2 w-4 rounded-full bg-sky-400 shadow-[0_0_10px_#38bdf8]" />
            <span className="anim-dust-l absolute -left-8 -top-3 block h-10 w-10 rounded-full bg-slate-300/35 blur-xs" />
            <span className="anim-dust-r absolute -left-2 -top-3 block h-10 w-10 rounded-full bg-slate-300/35 blur-xs" />
          </div>

          {/* Shockwave Ring along Floor */}
          <div
            aria-hidden="true"
            className="anim-shockwave pointer-events-none absolute bottom-4 left-1/2 h-10 w-72 rounded-[100%] border-2 border-blue-400/75"
          />

          {/* Forged Floor Plate */}
          <div className="relative z-0 h-2.5 w-full max-w-[440px] rounded-full bg-gradient-to-r from-transparent via-slate-600 to-transparent" />
          <div className="h-8 w-3/4 rounded-full bg-blue-500/10 blur-xl" />
        </div>

        <h1
          className="mt-8 text-center font-display text-4xl font-extrabold tracking-tight text-white sm:text-5xl"
          style={{ textWrap: 'balance' }}
        >
          {appTitle}
        </h1>
      </main>
    </div>
  );
}
