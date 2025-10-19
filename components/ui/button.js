import React from 'react';
import { cn } from './utils';

const sizeMap = {
  default: 'h-9 px-4 py-2',
  sm: 'h-8 px-3 py-1.5 text-xs',
  lg: 'h-10 px-6 py-2.5',
  icon: 'h-9 w-9 p-0',
};

export function Button({ className='', variant='default', size='default', asChild=false, style, ...props }){
  const base = 'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-all disabled:pointer-events-none disabled:opacity-50 outline-none focus-visible:ring-[3px] focus-visible:ring-[color-mix(in_oklab,var(--tiko-interactive,#00CFFF)_50%,transparent)]';
  const variants = {
    // Primary: brand gradient cyan->magenta with dark text
    primary: 'text-black',
    // Interactive: solid cyan fill
    interactive: 'bg-[var(--tiko-interactive,#00CFFF)] text-black hover:bg-[color-mix(in_oklab,var(--tiko-interactive,#00CFFF)_92%,black)]',
    // Default: outline/subtle by default for non-CTAs
    default: 'border bg-black/20 text-[var(--tiko-text-primary,#DADADA)] hover:bg-white/5 border-[var(--glass-border,rgba(255,255,255,0.12))] dark:border-[var(--glass-border,rgba(255,255,255,0.12))]',
    action: 'bg-[var(--tiko-action,#FF00CC)] text-black hover:bg-[color-mix(in_oklab,var(--tiko-action,#FF00CC)_92%,black)]',
    destructive: 'bg-red-600 text-white hover:bg-red-500',
    outline: 'border bg-black/20 text-[var(--tiko-text-primary,#DADADA)] hover:bg-white/5 border-[var(--glass-border,rgba(255,255,255,0.12))] dark:border-[var(--glass-border,rgba(255,255,255,0.12))]',
    secondary: 'bg-white/10 text-white hover:bg-white/15',
    ghost: 'hover:bg-white/10',
    link: 'text-[var(--tiko-interactive,#00CFFF)] underline-offset-4 hover:underline'
  };
  return (
    <button
      data-slot="button"
      className={cn(base, sizeMap[size]||sizeMap.default, variants[variant]||variants.default, 'rounded-md')}
      style={{
        borderRadius:'var(--tiko-button-radius,8px)',
        ...(variant==='primary' ? {
          backgroundImage: 'linear-gradient(90deg, var(--tiko-interactive,#00CFFF), var(--tiko-action,#FF00CC)), linear-gradient(var(--tiko-interactive,#00CFFF), var(--tiko-interactive,#00CFFF)), linear-gradient(var(--tiko-action,#FF00CC), var(--tiko-action,#FF00CC))',
          backgroundSize: 'calc(100% - 2px) 100%, 1px 100%, 1px 100%',
          backgroundPosition: '1px 0, 0 0, 100% 0',
          backgroundRepeat: 'no-repeat'
        } : {}),
        ...style
      }}
      {...props}
    />
  );
}
