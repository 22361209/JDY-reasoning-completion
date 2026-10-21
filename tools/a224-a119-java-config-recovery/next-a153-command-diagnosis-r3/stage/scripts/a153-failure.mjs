// A153-specific public failure projection. Codes are fixed by the frozen driver;
// arbitrary messages, stderr, SQL, argv and credential material never cross it.
const nativeCodes=new Set([
 'DOCKER_OUTCOME_UNKNOWN','BACKEND_CONTAINER_OUTCOME_UNKNOWN',
 'A105',
 'A136',
 'A153_PHASE_DATABASE',
 'ADMISSION_REQUIRED',
 'ALLOCATION_IDENTITY_UNKNOWN',
 'ALREADY_ALLOCATED',
 'BACKEND_ALLOCATION_CHANGED',
 'BACKEND_CONTAINER_PENDING',
 'BACKEND_IDENTITY_CHANGED',
 'BACKEND_INPUT_UNPINNED',
 'BACKEND_PENDING',
 'BACKEND_PHASE_OBSERVER_REQUIRED',
 'BACKEND_RESTART_REFUSED',
 'BACKEND_START_UNKNOWN',
 'BACKEND_STICKY_UNKNOWN',
 'BACKEND_TERMINAL_UNKNOWN',
 'BACKEND_TMP_SCOPE',
 'CACHED_IMAGE_PIN_CHANGED',
 'CHILD_CLOSE_UNKNOWN',
 'CLIENT_DRAIN_UNKNOWN',
 'CLIENT_NOT_DRAINED',
 'CLIENT_OWNERS_REQUIRED',
 'CLOSE_UNPAUSE_IDENTITY_CHANGED',
 'CONFIG_EXPECTED_DIGEST',
 'CONFIG_FORMAT',
 'CONFIG_OVERRIDE_REFUSED',
 'CONTAINER_IDENTITY_CHANGED',
 'CONTAINER_START_UNKNOWN',
 'CONTROL_CLASS_MODE',
 'CONTROL_CLASS_SCOPE',
 'CONTROL_DIRECTORY_CHANGED',
 'CONTROL_DIRECTORY_PIN_REQUIRED',
 'CONTROL_FILE_SET_CHANGED',
 'CONTROL_FILE_TYPE',
 'CONTROL_SYMLINK',
 'DAEMON_CHANGED',
 'DEV_AUTH_REFUSED',
 'DOCKER_SOCKET_TYPE',
 'EXACT_CID_REQUIRED',
 'FENCE_CONTROL_REQUIRED',
 'FIXED_PORT_BUSY',
 'FORMAL_JDBC_REFUSED',
 'FORMAL_REDIS_REFUSED',
 'HOST_IDENTITY_CHANGED',
 'IMMUTABLE_IMAGE_REQUIRED',
 'INPUT_PINS_REQUIRED',
 'INPUT_REALPATH_CHANGED',
 'INPUT_SHA_CHANGED',
 'INPUT_TYPE_CHANGED',
 'INSPECT_COUNT',
 'INSPECT_EMPTY',
 'ISOLATED_DATA_ENDPOINT_REQUIRED',
 'ISOLATED_JAR_REQUIRED',
 'JAR_CHANGED',
 'JDK21_REQUIRED',
 'JOURNAL_SECRET_REFUSED',
 'JRE_IMAGE_REQUIRED',
 'LOG_SCOPE',
 'LOOPBACK_REQUIRED',
 'NETWORK_CHANGED',
 'NETWORK_UNKNOWN',
 'OWNED_ENDPOINT_PLAN_REQUIRED',
 'OWNER_CLOSED',
 'OWNER_UNCERTAIN',
 'PAUSE_IDENTITY',
 'PAUSE_OUTCOME_UNKNOWN',
 'PAUSE_SCOPE',
 'PENDING_BACKEND',
 'PENDING_LAUNCH_BLOCKS_CLEANUP',
 'PENDING_LAUNCH_UNKNOWN',
 'PHASE_BUSY',
 'PHASE_CONFIG_PIN_CHANGED',
 'PHASE_CONFIG_REQUIRED',
 'PHASE_ID_REUSED',
 'PHASE_PATH_INVALID',
 'PINNED_DAEMON_REQUIRED',
 'PORT_SCOPE',
 'PORT_SCOPE_INVALID',
 'PRIVATE_ENV_REQUIRED',
 'PRIVATE_JOURNAL_DIRECTORY',
 'PRIVATE_JOURNAL_REQUIRED',
 'PROCESS_ABSENT',
 'PROCESS_OR_LISTENER_REMAINS',
 'PROXY_IDENTITY_CHANGED',
 'PROXY_SCOPE',
 'PS_FORMAT_UNKNOWN',
 'REDIS_SCOPE_REFUSED',
 'RESUME_IDENTITY',
 'RESUME_OUTCOME_UNKNOWN',
 'RESUME_SCOPE',
 'RETAIN_SUBSTRATE',
 'RUN_ID_PROOF_REQUIRED',
 'RUN_SCOPE_REQUIRED',
 'SIGNAL_IDENTITY_CHANGED',
 'SQL_BUDGET',
 'SQL_SCOPE_REFUSED',
 'STOP_IDENTITY_UNKNOWN',
 'SUBSTRATE_SCOPE_REQUIRED',
 'TEMPORARY_REGRESSION_GUARD_REQUIRED',
 'VOLUME_CHANGED'
]);
const commandSteps=new Set(['SQL_GENERAL','DATABASE_IDENTITY','LOGIN_DATABASE_IDENTITY','LOGIN_ACTOR_IDENTITY','REDIS_SCAN','REDIS_COMMAND']);
const commandOperations=new Set(['CONTAINER_IDENTITY','DAEMON_PROBE','DAEMON_IDENTITY','EXECUTE']);
const commandCategories=new Set(['TIMEOUT','NONZERO_EXIT','OUTPUT_LIMIT','IDENTITY_MISMATCH','SIGNALLED','SPAWN_FAILED','IO_FAILED','UNCLASSIFIED']);
const identityCodes=new Set(['A153_OWNED_CONTAINER_REQUIRED','A153_DAEMON_IDENTITY_MISMATCH','CONTAINER_IDENTITY_CHANGED','DAEMON_CHANGED','INSPECT_COUNT','INSPECT_EMPTY']);
const errnos=new Set(['ETIMEDOUT','ENOBUFS','ERR_CHILD_PROCESS_STDIO_MAXBUFFER','ENOENT','EACCES','EPERM','EMFILE','ENFILE','EAGAIN','ENOMEM','EIO','EPIPE']);
const signals=new Set(['SIGTERM','SIGKILL','SIGINT','SIGABRT','SIGHUP','SIGPIPE','SIGSEGV','SIGBUS','SIGILL','SIGQUIT']);
function commandPoint(v){return v&&Number.isSafeInteger(v.sequence)&&v.sequence>0&&commandSteps.has(v.step)&&commandOperations.has(v.operation)&&['pg','redis'].includes(v.role)&&[null,'fault','formal'].includes(v.phase)?Object.freeze({sequence:v.sequence,step:v.step,operation:v.operation,role:v.role,phase:v.phase}):null;}
export function projectA153CommandFailure(error,context){
 const point=commandPoint(context);if(!point)throw Error('A153_COMMAND_DIAGNOSTIC_CONTEXT_INVALID');
 const errno=errnos.has(error?.code)?error.code:null,signal=signals.has(error?.signal)?error.signal:null;
 const exitCode=Number.isInteger(error?.status)&&error.status>=0&&error.status<=255?error.status:null;
 const identity=identityCodes.has(error?.code)||identityCodes.has(error?.message);
 const category=['ENOBUFS','ERR_CHILD_PROCESS_STDIO_MAXBUFFER'].includes(errno)?'OUTPUT_LIMIT':errno==='ETIMEDOUT'?'TIMEOUT':identity?'IDENTITY_MISMATCH':exitCode!==null&&exitCode!==0?'NONZERO_EXIT':signal?'SIGNALLED':['ENOENT','EACCES','EPERM','EMFILE','ENFILE','EAGAIN','ENOMEM'].includes(errno)?'SPAWN_FAILED':['EIO','EPIPE'].includes(errno)?'IO_FAILED':'UNCLASSIFIED';
 let sqlState=null;const stderr=error?.stderr;
 if(point.operation==='EXECUTE'&&point.role==='pg'&&(typeof stderr==='string'||Buffer.isBuffer(stderr))&&Buffer.byteLength(stderr)<=1024*1024){
  const matches=[...String(stderr).matchAll(/^ERROR:\s+([0-9A-Z]{5})\s*$/gm)];
  if(matches.length===1)sqlState=matches[0][1];
 }
 return Object.freeze({...point,category,code:'A153_COMMAND_'+category,exitCode,signal,errno,sqlState,
  nativeClientStarted:Number.isInteger(error?.pid)&&error.pid>0?'OBSERVED':point.operation==='EXECUTE'?'UNKNOWN':'NOT_OBSERVED',
  serverExecution:'UNKNOWN',lastSuccessfulStep:commandPoint(context.lastSuccessfulStep),lastCompletedCommand:commandPoint(context.lastCompletedCommand)});
}
export function publicA153CommandFailure(v){
 if(!v||!commandPoint(v)||!commandCategories.has(v.category)||v.code!=='A153_COMMAND_'+v.category)return null;
 return {...commandPoint(v),category:v.category,code:v.code,exitCode:Number.isInteger(v.exitCode)&&v.exitCode>=0&&v.exitCode<=255?v.exitCode:null,
  signal:signals.has(v.signal)?v.signal:null,errno:errnos.has(v.errno)?v.errno:null,
  sqlState:typeof v.sqlState==='string'&&/^[0-9A-Z]{5}$/.test(v.sqlState)?v.sqlState:null,
  nativeClientStarted:['OBSERVED','NOT_OBSERVED','UNKNOWN'].includes(v.nativeClientStarted)?v.nativeClientStarted:'UNKNOWN',
  serverExecution:'UNKNOWN',lastSuccessfulStep:commandPoint(v.lastSuccessfulStep),lastCompletedCommand:commandPoint(v.lastCompletedCommand)};
}
export function safeA153Failure(error,stage,phase=null){
 for(let depth=0;depth<4;depth++){const nested=Object.getOwnPropertyDescriptor(error??{},'errors')?.value;if(!Array.isArray(nested)||!nested.length)break;error=nested[0];}
 const candidate=typeof error?.code==='string'&&(/^(?:A153_|A208_)[A-Z0-9_]{1,90}$/.test(error.code)||nativeCodes.has(error.code))?error.code:typeof error?.message==='string'&&/^(?:A153_|A208_)[A-Z0-9_]{1,90}$/.test(error.message)?error.message:['ENOENT','EACCES','EPIPE','ETIMEDOUT','ECONNREFUSED','ERR_ASSERTION','EIO','ENOSPC','EMFILE','ENFILE','EROFS','EBUSY'].includes(error?.code)?error.code:'A153_OPERATION_FAILED';
 const command=publicA153CommandFailure(error?.a153CommandFailure);return {stage,phase,code:candidate,...(command?{command}: {})};
}
export function preserveA153Failure(primary,secondary,stage,phase=null){
 if(!primary){primary=secondary;primary.a153FirstFailure??=safeA153Failure(secondary,stage,phase);return primary;}
 primary.a153CleanupFailures??=[];primary.a153CleanupFailures.push(safeA153Failure(secondary,stage,phase));return primary;
}
