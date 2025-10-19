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
  return <div data-slot="tabs-list" className={cn('inline-flex h-9 w-fit items-center justify-center rounded-xl p-[3px] bg-white/5 border border-white/10 backdrop-blur', className)} {...props}>{children}</div>;
}

export function TabsTrigger({ value, children, className='', ...props }){
  const { activeTab, setActiveTab } = useContext(TabsContext);
  const isActive = activeTab === value;
  return (
    <button
      data-slot="tabs-trigger"
      onClick={()=> setActiveTab(value)}
      className={cn('inline-flex h-[calc(100%-1px)] flex-1 items-center justify-center gap-1.5 rounded-xl border border-transparent px-2 py-1 text-sm font-medium whitespace-nowrap transition-[color,box-shadow]', isActive && 'bg-white/10 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.12)]', className)}
      {...props}
    >{children}</button>
  );
}

export function TabsContent({ value, children, className='', ...props }){
  const { activeTab } = useContext(TabsContext);
  if(activeTab !== value) return null;
  return <div data-slot="tabs-content" className={cn('flex-1 outline-none', className)} {...props}>{children}</div>;
}

