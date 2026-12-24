import {useSyncExternalStore} from 'react';

function basePath(){return (globalThis as any).__PORTFOLIO_BASE__ || ""}
function stripBase(path:string){const base=basePath(); if(base && path.startsWith(base)) return path.slice(base.length)||"/"; return path||"/"}
function withBase(path:string){const base=basePath(); if(!base) return path; return base + (path === "/" ? "/" : path)}
export function navigate(href:string){history.pushState({},"",withBase(href));dispatchEvent(new Event('popstate'));window.scrollTo(0,0)}
export function usePathname(){return useSyncExternalStore(cb=>{addEventListener('popstate',cb);return()=>removeEventListener('popstate',cb)},()=>stripBase(location.pathname),()=>stripBase(location.pathname))}
export function useRouter(){return {push:navigate,replace:navigate,refresh:()=>dispatchEvent(new Event('popstate')),back:()=>history.back()}}
export function useSearchParams(){usePathname();return new URLSearchParams(location.search)}
export function useParams(){const p=usePathname();return {id:p.split('/')[2]||''}}
export function redirect(p:string){navigate(p)}
