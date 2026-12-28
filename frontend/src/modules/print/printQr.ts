// QR Model 2, byte mode, level L. URLs from URLSearchParams are ASCII.
// Block counts and parity bytes per block, indexed by symbol version.
const blocks = [0,1,1,1,1,1,2,2,2,2,4,4,4,4,4,6,6,6,6,7,8,8,9,9,10,12,12,12,13,14,15,16,17,18,19,19,20,21,22,24,25];
const parity = [0,7,10,15,20,26,18,20,24,30,18,20,24,26,30,22,24,28,30,28,28,28,28,30,30,26,28,...Array(14).fill(30)];
function multiply(a:number,b:number) {
  let product=0;
  while (b) {
    if (b&1) product^=a;
    a=(a<<1)^((a&128)?0x11d:0);
    b>>=1;
  }
  return product;
}
function encode(bytes:Uint8Array,v:number,total:number) {
  const n=blocks[v], degree=parity[v], size=total-n*degree;
  const bits:number[]=[];
  function put(x:number,len:number) {
    for(let i=len-1;i>=0;i--) bits.push((x>>i)&1);
  }
  put(4,4);
  put(bytes.length,v<10?8:16);
  for(const b of bytes) put(b,8);
  put(0,4);
  for(let i=0;bits.length<size*8;i++) put(i%2?17:236,8);
  let poly=[1];
  for(let i=0,root=1;i<degree;i++,root=multiply(root,2)) {
    poly=[...poly,0].map((c,j)=>c^(j?multiply(poly[j-1],root):0));
  }
  let at=0;
  const chunks=Array.from({length:n},(_,i)=>{
    const len=Math.floor(size/n)+Number(i>=n-size%n);
    const data=Array.from({length:len},()=>{
      let b=0;
      for(let k=0;k<8;k++) b=b*2+bits[at++];
      return b;
    });
    const rem=[...data,...Array(degree).fill(0)];
    for(let j=0;j<len;j++) {
      const factor=rem[j];
      poly.forEach((x,k)=>rem[j+k]^=multiply(x,factor));
    }
    return [data,rem.slice(len)];
  });
  bits.length=0;
  for(const section of [0,1]) for(let i=0;i<chunks[n-1][section].length;i++)
    for(const chunk of chunks) if(i<chunk[section].length) put(chunk[section][i],8);
  return bits;
}
export function qrMatrix(url:string) {
  const bytes=new TextEncoder().encode(url);
  for(let v=1;v<=40;v++) {
    const n=17+4*v, count=Math.floor(v/7)+2;
    let modules=(16*v+128)*v+64;
    if(v>=2) modules-=(25*count-10)*count-55;
    if(v>=7) modules-=36;
    const total=Math.floor(modules/8);
    if(bytes.length+(v<10?2:3)>total-blocks[v]*parity[v]) continue;
    const m=Array.from({length:n},()=>Array<number>(n).fill(-1));
    function square(x:number,y:number,r:number) {
      for(let i=-r;i<=r;i++) for(let j=-r;j<=r;j++) {
        const d=Math.max(Math.abs(i),Math.abs(j));
        if(m[y+i]?.[x+j]===-1) m[y+i][x+j]=Number(d!==(r===2?1:2) && d!==4);
      }
    }
    square(3,3,4); square(n-4,3,4); square(3,n-4,4);
    if(v>1) {
      const step=v===32?26:Math.ceil((n-13)/(2*count-2))*2;
      const pos=Array.from({length:count},(_,i)=>i?n-7-step*(count-1-i):6);
      for(const x of pos) for(const y of pos) if(m[y][x]<0) square(x,y,2);
    }
    for(let i=8;i<n-8;i++) if(m[6][i]<0) m[6][i]=m[i][6]=1-i%2;
    if(v>=7) {
      let rem=v<<12;
      for(let i=17;i>=12;i--) if(rem>>i) rem^=0x1f25<<(i-12);
      for(let i=0;i<18;i++) {
        const a=n-11+i%3,b=Math.floor(i/3);
        m[a][b]=m[b][a]=((v<<12|rem)>>i)&1;
      }
    }
    // Format information for L, mask 0, including BCH and format mask.
    for(let i=0;i<15;i++) {
      const bit=(0x77c4>>i)&1;
      m[i<6?i:i<8?i+1:n-15+i][8]=bit;
      m[8][i<8?n-1-i:i===8?7:14-i]=bit;
    }
    m[n-8][8]=1;
    const bits=encode(bytes,v,total);
    let index=0,up=true;
    for(let x=n-1;x>0;x-=2,up=!up) {
      if(x===6) x--;
      for(let j=0;j<n;j++) {
        const y=up?n-1-j:j;
        for(const col of [x,x-1]) if(m[y][col]<0) m[y][col]=(bits[index++]||0)^Number((y+col)%2===0);
      }
    }
    return m;
  }
  throw new Error("二维码地址过长，请缩短公网域名路径");
}

export function ticketQr(value:string) {
  const matrix = qrMatrix(value);
  const size = matrix.length + 8;
  return { viewBox: `-4 -4 ${size} ${size}`,
    path: matrix.flatMap((row,y)=>row.map((bit,x)=>bit ? `M${x} ${y}h1v1h-1z` : "")).join("") };
}
