import { useEffect, useRef, useState, type CSSProperties } from 'react';

const GAP = 40;

/** One line of text that glides sideways only when it does not fit. */
export function Marquee({ text, className = '' }: { text: string; className?: string }) {
  const box = useRef<HTMLSpanElement>(null);
  const inner = useRef<HTMLSpanElement>(null);
  const [travel, setTravel] = useState(0);

  useEffect(() => {
    const outer = box.current;
    const content = inner.current;
    if (!outer || !content) return;
    const measure = () => {
      const extra = content.offsetWidth - outer.clientWidth;
      setTravel(extra > 2 ? content.offsetWidth + GAP : 0);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(outer);
    return () => { observer.disconnect(); };
  }, [text]);

  const style = travel
    ? ({ '--uf-marquee-travel': `-${travel}px`, animationDuration: `${Math.max(7, travel / 28)}s` } as CSSProperties)
    : undefined;
  return (
    <span ref={box} className={`block overflow-hidden whitespace-nowrap ${travel ? 'uf-marquee-mask' : ''} ${className}`} title={text}>
      <span className={`inline-flex ${travel ? 'uf-marquee' : ''}`} style={style}>
        <span ref={inner}>{text}</span>
        {travel > 0 && <span aria-hidden style={{ paddingLeft: GAP }}>{text}</span>}
      </span>
    </span>
  );
}
