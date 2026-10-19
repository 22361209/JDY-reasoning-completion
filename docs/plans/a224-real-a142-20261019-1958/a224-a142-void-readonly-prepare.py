import hashlib,json,os,pathlib
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');T=R/'tools/a224-a119-java-config-recovery';C=json.loads(pathlib.Path('/private/tmp/a224-current-a142.json').read_text());O=pathlib.Path(C['outputRoot']);E=O/'evidence';Q=T/'next-a142-void-readonly'
Q.mkdir(mode=0o700)
p=json.loads((pathlib.Path(C['proposalDir'])/'A142-PROPOSAL.json').read_text());run=p['runId'];actor=next(x for x in p['actors'] if x['label']=='a142_warehouse');assert len(run)==32 and run.isalnum()
lit=lambda s:"'"+s.replace("'","''")+"'"
query=f"""BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='10s'; SET LOCAL lock_timeout='1s';
WITH h AS (SELECT * FROM public.sales_return WHERE remark={lit('A142-'+run+'-void')}),
l AS (SELECT r.* FROM public.sys_operation_log r JOIN h ON r.target_no=h.bill_no
      WHERE r.action_code='VOID' AND r.target_type='sales_return' AND r.success=TRUE),
expected AS (SELECT jsonb_build_object('status','DRAFT','currency',h.currency,'amount',h.total_amount,'version',h.version-1,
 'sourceCount',(SELECT count(*) FROM public.sales_return_line x WHERE x.bill_id=h.id),
 'quantity',(SELECT COALESCE(sum(x.qty),0) FROM public.sales_return_line x WHERE x.bill_id=h.id),
 'settledAmount',0,'outstandingAmount',0) AS before_state,
 jsonb_build_object('status','VOID','currency',h.currency,'amount',h.total_amount,'version',h.version,
 'sourceCount',(SELECT count(*) FROM public.sales_return_line x WHERE x.bill_id=h.id),
 'quantity',(SELECT COALESCE(sum(x.qty),0) FROM public.sales_return_line x WHERE x.bill_id=h.id),
 'settledAmount',0,'outstandingAmount',0) AS after_state FROM h)
SELECT jsonb_build_object(
 'databaseMatches',current_database()='jdy_erp','databaseUserMatches',current_user='jdy','schemaMatches',current_schema()='public',
 'headerCount',(SELECT count(*) FROM h),'successLogCount',(SELECT count(*) FROM l),
 'headerIsVoid',(SELECT status='VOID' FROM h),
 'verifiedUsernameMatches',(SELECT void_verified_username={lit(actor['username'])} FROM h),
 'reasonNonblank',(SELECT NULLIF(BTRIM(void_reason),'') IS NOT NULL FROM h),
 'voidTimestampPresent',(SELECT voided_at IS NOT NULL FROM h),
 'verifiedTimestampEqualsVoid',(SELECT voided_at IS NOT DISTINCT FROM void_verified_at FROM h),
 'updatedTimestampEqualsVoid',(SELECT voided_at IS NOT DISTINCT FROM updated_at FROM h),
 'logModuleMatches',(SELECT module_code='SALES' FROM l),
 'logActorTypeMatches',(SELECT actor_type='USER' FROM l),
 'logActorUsernameMatches',(SELECT actor_username={lit(actor['username'])} FROM l),
 'logOperatedByMatches',(SELECT operated_by={lit(actor['userId'])}::uuid FROM l),
 'logAccountIdMatches',(SELECT account_set_id='00000000-0000-0000-0000-000000000001'::uuid FROM l),
 'logAccountCodeMatches',(SELECT account_set_code='BLD-TEST' FROM l),
 'logTargetIdMatches',(SELECT l.target_id::text=h.id::text FROM l CROSS JOIN h),
 'logBeforeStateObject',(SELECT jsonb_typeof(to_jsonb(l)->'before_state')='object' FROM l),
 'logAfterStateObject',(SELECT jsonb_typeof(to_jsonb(l)->'after_state')='object' FROM l),
 'logBeforeStateMatchesCurrentSourceShape',(SELECT (to_jsonb(l)->'before_state')=expected.before_state FROM l CROSS JOIN expected),
 'logAfterStateMatchesCurrentSourceShape',(SELECT (to_jsonb(l)->'after_state')=expected.after_state FROM l CROSS JOIN expected),
 'allBeforeStateKeysKnown',(SELECT NOT EXISTS(SELECT 1 FROM jsonb_object_keys(to_jsonb(l)->'before_state') k WHERE k NOT IN ('status','currency','amount','version','sourceCount','quantity','settledAmount','outstandingAmount')) FROM l),
 'allAfterStateKeysKnown',(SELECT NOT EXISTS(SELECT 1 FROM jsonb_object_keys(to_jsonb(l)->'after_state') k WHERE k NOT IN ('status','currency','amount','version','sourceCount','quantity','settledAmount','outstandingAmount')) FROM l)
)::text;
COMMIT;
"""
(Q/'predicates.sql').write_text(query);os.chmod(Q/'predicates.sql',0o600)
def pin(q):b=q.read_bytes();return {'path':str(q),'sha256':hashlib.sha256(b).hexdigest(),'bytes':len(b)}
scope={'task':'A142_VOID_READONLY','runId':run,'approved':True,'sourcePin':None,'queryPin':pin(Q/'predicates.sql'),'postflightPin':pin(E/'POSTFLIGHT.json'),'proposalPin':pin(pathlib.Path(C['proposalDir'])/'A142-PROPOSAL.json'),'evidenceDirectory':str(E),'maximumRuns':1,'maximumReadonlyTransactions':1,'nativeMutations':0,'databaseWrites':0,'passwordReads':0,'currentPredicateProjectionOnly':True,'noOriginalBeforeImageReconstruction':True,'wholeOrdinalAccepted':False}
(E/'A142-VOID-READONLY-SCOPE-DRAFT.json').write_text(json.dumps(scope,indent=2)+'\n')
print(json.dumps({'status':'A142_READONLY_PREDICATE_QUERY_PREPARED','queryPin':scope['queryPin'],'actualRuns':0}))
