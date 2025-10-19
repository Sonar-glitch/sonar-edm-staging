import React, { useState, createContext, useContext } from 'react';
import { cn } from './utils';

const TabsContext = createContext();

export function Tabs({ defaultValue, children, className='', ...props }){
  const [activeTab, setActiveTab] = useState(defaultValue);
  return <TabsContext.Provider value={{activeTab,setActiveTab}}>
    <div className={cn('flex flex-col gap-2', className)} {...props}>{children}</div>
  </TabsContext.Provider>;
}

export function TabsList({ children, className='', ...props }){
  return <div data-slot="tabs-list" className={cn('inline-grid w-full items-center justify-center p-0 bg-transparent border-0', className)} {...props}>{children}</div>;
}

export function TabsTrigger({ value, children, className='', ...props }){
  const { activeTab, setActiveTab } = useContext(TabsContext);
  const isActive = activeTab === value;
  return (
    <button
      data-slot="tabs-trigger"
      onClick={()=> setActiveTab(value)}
      className={cn(
        'inline-flex h-[calc(100%-1px)] w-full items-center justify-center gap-2 rounded-xl border border-transparent px-3 py-2 text-sm font-semibold whitespace-nowrap transition-[color,box-shadow] focus:outline-none',
        isActive
          ? 'text-black shadow-[inset_0_0_0_1px_rgba(255,255,255,0.15),inset_0_1px_0_rgba(255,255,255,0.08)]'
          : 'text-[color-mix(in_oklab,var(--tiko-text-primary,#DADADA)_65%,transparent)] hover:text-[var(--tiko-text-primary,#DADADA)]',
        className
      )}
      style={isActive ? {
        backgroundImage: 'linear-gradient(90deg, var(--tiko-interactive,#00CFFF), var(--tiko-action,#FF00CC)), linear-gradient(var(--tiko-interactive,#00CFFF), var(--tiko-interactive,#00CFFF)), linear-gradient(var(--tiko-action,#FF00CC), var(--tiko-action,#FF00CC))',
        backgroundSize: 'calc(100% - 2px) 100%, 1px 100%, 1px 100%',
        backgroundPosition: '1px 0, 0 0, 100% 0',
        backgroundRepeat: 'no-repeat'
      } : undefined}
      {...props}
    >{children}</button>
  );
}

export function TabsContent({ value, children, className='', ...props }){
  const { activeTab } = useContext(TabsContext);
  if(activeTab !== value) return null;
  return <div data-slot="tabs-content" className={cn('flex-1 outline-none', className)} {...props}>{children}</div>;
}

