// Both old (sha256-multer random name) and new (sha256-UUID) private blob keys.
export const privateAttachmentPattern=`${"[a-fA-F0-9]".repeat(64)}-[a-fA-F0-9-]{16,64}`;
export const privateAttachmentDeny=[".env",".env.*","*.{crt,pem}","**/.git/**","**/uploads/**",`**/${"[a-fA-F0-9]".repeat(64)}-*`];
const privateKey=new RegExp(`(?:^|/)${privateAttachmentPattern}(?:/|$|[?#])`,"i");
export function isPrivateAttachmentRequest(url:string|undefined){if(!url)return false;try{let pathname=url.split("?")[0]!;for(let i=0;i<3;i++){const decoded=decodeURIComponent(pathname);if(decoded===pathname)break;pathname=decoded;}pathname=pathname.replaceAll("\\","/");return pathname.includes("\0")||pathname.includes("%")||privateKey.test(pathname);}catch{return true;}}
