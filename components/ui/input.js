import React from 'react';
import { cn } from './utils';

export function Input({ className='', type='text', ...props }){
  const base = 'file:text-foreground placeholder:text-[var(--tiko-text-secondary,#999)] selection:bg-[var(--tiko-interactive,#00CFFF)] selection:text-black border border-[var(--glass-border,rgba(255,255,255,0.12))] bg-black/20 text-[var(--tiko-text-primary,#DADADA)] rounded-md h-9 w-full px-3 py-1 outline-none focus-visible:ring-[3px] focus-visible:ring-[color-mix(in_oklab,var(--tiko-interactive,#00CFFF)_50%,transparent)] focus-visible:border-[var(--tiko-interactive,#00CFFF)] transition-[color,box-shadow]';
  return <input type={type} data-slot="input" className={cn(base, className)} {...props} />;
}
