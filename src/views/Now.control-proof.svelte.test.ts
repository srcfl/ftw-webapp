import {test,expect,vi} from 'vitest'
import {render,cleanup} from '@testing-library/svelte'
import Now from './Now.svelte'
import {SiteStore} from '$lib/state/site.svelte'
import {LoopbackCarrier} from '$lib/carrier/loopback'
import {SimBox} from '$lib/sim/box'

test('a ring label opens its node’s page, and Core’s alarm still marks the ring',async()=>{
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026,6,15,12))
  const box=new SimBox({now:()=>Date.now()})
  const site=new SiteStore('proof-test')
  const api=site.api.bind(site)
  vi.spyOn(site,'api').mockImplementation(req=>{
    if(req.path!=='/api/status') return api(req)
    const status={grid_w:1000,load_w:500,drivers:{sungrow:{status:'ok',bat_w:1000}},control_feedback:[
      {driver:'sungrow',kind:'battery',mode:'planner_arbitrage',on_plan:true,status:'following',reason:'power_observed',severity:'info',evidence:'confirmed',readings_fresh:true,actual_w:1000,confirmed_at_ms:Date.now()},
      {driver:'easee',kind:'ev',status:'no_contact',reason:'readings_lost',severity:'alarm',evidence:'accepted',readings_fresh:false,actual_w:null},
    ]}
    return Promise.resolve({status:200,headers:{},body:new TextEncoder().encode(JSON.stringify(status))})
  })
  try {
    site.connect(new LoopbackCarrier(box,{latencyMs:0}))
    const view=render(Now,{props:{site}})
    for(let i=0;i<200;i++){box.tick(20);await vi.advanceTimersByTimeAsync(20)}
    expect(view.queryByText('Are we in control?')).toBeNull()
    const button=document.querySelector<HTMLElement>('[data-node="battery"]')!
    expect(button.getAttribute('aria-label')).not.toMatch(/tier/i)
    // Core's alarm on the charger reaches the ring from the box's snapshot.
    expect(document.querySelector('[data-node="car"] .mark')?.getAttribute('data-tone')).toBe('alarm')
    button.dispatchEvent(new MouseEvent('click',{bubbles:true}))
    await vi.advanceTimersByTimeAsync(10)
    expect(location.hash).toBe('#/node/battery')
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    // The answer itself is on the page: NodeView.svelte.test.ts.
  } finally {
    cleanup(); site.destroy(); history.replaceState(null,'','/'); vi.useRealTimers(); vi.restoreAllMocks()
  }
})

test('an EV tap goes straight to charging controls even when status carries evidence',async()=>{
 vi.useFakeTimers();vi.setSystemTime(new Date(Date.UTC(2026,6,15,18,30)));
 const box=new SimBox({now:()=>Date.now()});const site=new SiteStore('ev-proof-test');
 const api=site.api.bind(site);
 vi.spyOn(site,'api').mockImplementation(req=>req.path==='/api/status' ? Promise.resolve({status:200,headers:{},body:new TextEncoder().encode(JSON.stringify({drivers:{easee:{status:'ok',ev_w:7200}},control_feedback:[{driver:'easee',kind:'ev',status:'following',reason:'power_observed',severity:'info',evidence:'measured',readings_fresh:true,actual_w:7200}]}))}) : api(req));
 try {
  site.connect(new LoopbackCarrier(box,{latencyMs:0}));render(Now,{props:{site}});
  for(let i=0;i<200;i++){box.tick(20);await vi.advanceTimersByTimeAsync(20)}
  document.querySelector<HTMLElement>('[data-node="car"]')!.click();
  for(let i=0;i<200;i++){box.tick(20);await vi.advanceTimersByTimeAsync(20)}
  const dialog=document.querySelector('[role="dialog"]')!;
  expect(dialog?.getAttribute('aria-label')).toBe('EV charger');
  expect(dialog.textContent).toContain('Charge now');
  expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
 } finally {cleanup();site.destroy();vi.useRealTimers();vi.restoreAllMocks()}
});
