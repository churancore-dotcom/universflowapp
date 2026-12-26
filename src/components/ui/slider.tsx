import * as React from "react";
import * as SliderPrimitive from "@radix-ui/react-slider";

import { cn } from "@/lib/utils";
import { thumbStretch } from "@/lib/liquidMotion";

const Slider = React.forwardRef<
  React.ElementRef<typeof SliderPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof SliderPrimitive.Root>
>(({ className, onValueChange, onValueCommit, ...props }, ref) => {
  const thumb = React.useRef<HTMLSpanElement>(null);
  const last = React.useRef({ value: 0, time: 0 });
  const timer = React.useRef(0);
  React.useEffect(() => () => { window.clearTimeout(timer.current); }, []);
  const settle = () => {
    const el = thumb.current;
    if (!el) return;
    el.removeAttribute("data-stretching");
    el.style.scale = "";
  };
  // The thumb stretches along the track with drag speed and springs back when it stops.
  const stretch = (value: number[]) => {
    const el = thumb.current;
    const current = value[0];
    if (!el || current === undefined) return;
    const now = performance.now();
    const range = (props.max ?? 100) - (props.min ?? 0) || 1;
    const amount = last.current.time ? thumbStretch((current - last.current.value) / range, now - last.current.time) : 0;
    last.current = { value: current, time: now };
    el.setAttribute("data-stretching", "");
    el.style.scale = props.orientation === "vertical" ? `${1 - amount * 0.4} ${1 + amount}` : `${1 + amount} ${1 - amount * 0.4}`;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(settle, 90);
  };
  return (
  <SliderPrimitive.Root
    onValueChange={(value) => { stretch(value); onValueChange?.(value); }}
    onValueCommit={(value) => { last.current.time = 0; settle(); onValueCommit?.(value); }}
    ref={ref}
    className={cn(
      "relative flex touch-none select-none items-center data-[orientation=horizontal]:w-full data-[orientation=vertical]:h-full data-[orientation=vertical]:w-5 data-[orientation=vertical]:flex-col",
      className,
    )}
    {...props}
  >
    <SliderPrimitive.Track className="relative grow overflow-hidden rounded-full bg-secondary data-[orientation=horizontal]:h-2 data-[orientation=horizontal]:w-full data-[orientation=vertical]:h-full data-[orientation=vertical]:w-2">
      <SliderPrimitive.Range className="absolute bg-primary data-[orientation=horizontal]:h-full data-[orientation=vertical]:w-full" />
    </SliderPrimitive.Track>
    <SliderPrimitive.Thumb ref={thumb} className="uf-slider-thumb block h-5 w-5 rounded-full border-2 border-primary bg-background ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50" />
  </SliderPrimitive.Root>
  );
});
Slider.displayName = SliderPrimitive.Root.displayName;

export { Slider };
