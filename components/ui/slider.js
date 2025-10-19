import React from 'react';

export function Slider({ value, onChange, min=0, max=100, step=1, className='' }){
  return (
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e)=> onChange?.(Number(e.target.value))}
      className={
        'w-full h-2 rounded-full appearance-none outline-none ' +
        'bg-gradient-to-r from-[var(--tiko-interactive,#00CFFF)] to-[var(--tiko-action,#FF00CC)] ' +
        'focus-visible:ring-[3px] focus-visible:ring-[color-mix(in_oklab,var(--tiko-interactive,#00CFFF)_50%,transparent)] ' +
        className
      }
      style={{ WebkitAppearance:'none' }}
    />
  );
}
