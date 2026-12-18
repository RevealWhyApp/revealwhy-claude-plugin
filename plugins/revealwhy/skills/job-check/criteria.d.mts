export function criteria(steps:Array<{goal:string;success:string[];requires?:string}>):{
 kind:string;setup:string;expect:string;control:string;limit:number|null;unaided:boolean
};
