import assert from 'node:assert/strict';
import {nativeAdapter} from '../scripts/local-runtime.mjs';
// Public bytes only. Exercise the actual adapter's early-reader-exit boundary.
const result=await nativeAdapter().command(process.execPath,['-e','process.stdin.destroy();process.exit(0)'],{
 stdin:'a'.repeat(1048576),env:{PATH:'/usr/bin:/bin'},timeout:5000
});
assert.equal(result.closed,true);assert.equal(result.timedOut,false);
assert.equal(result.code,0);assert.equal(result.signal,null);
assert.equal(result.stdinError,true);assert.equal(result.out,'');assert.equal(result.err,'');
process.stdout.write(JSON.stringify({kind:'OWNER_STDIN_CLOSURE',status:'PASS',stdinErrorObserved:true,childClosed:true,businessRuns:0,network:0})+'\n');
