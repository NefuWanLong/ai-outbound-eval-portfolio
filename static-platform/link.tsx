import React from 'react';import {navigate} from './navigation';
export default function Link({href,children,...props}:any){return <a {...props} href={href} onClick={e=>{props.onClick?.(e);if(!e.defaultPrevented&&!e.metaKey&&!e.ctrlKey&&typeof href==='string'&&href.startsWith('/')){e.preventDefault();navigate(href)}}}>{children}</a>}
