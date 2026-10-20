"""Lossless A153 input-format projection of six already accepted real results."""
from pathlib import Path
import datetime, hashlib, json, os, stat

F = Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-remaining-evidence-closure-20261020-2145')
OLD = Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a220-owner-read-diagnostic-20261020-1820/evidence')
ORDINALS = [93,106,107,111,112,121]

def pin(path):
    path = Path(path); before = path.lstat()
    assert stat.S_ISREG(before.st_mode) and path.resolve() == path and not path.is_symlink()
    data = path.read_bytes(); after = path.lstat()
    assert (before.st_dev,before.st_ino,before.st_size,before.st_mtime_ns) == (after.st_dev,after.st_ino,after.st_size,after.st_mtime_ns)
    return {'path':str(path),'sha256':hashlib.sha256(data).hexdigest(),'size':len(data)}

def read_pin(value):
    actual = pin(value['path'])
    assert actual['sha256'] == value['sha256']
    assert actual['size'] == value.get('size',value.get('bytes'))
    return json.loads(Path(value['path']).read_text()), actual

def put(path, value):
    fd = os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,'w') as stream:
        json.dump(value,stream,ensure_ascii=False,indent=2)
        stream.write('\n'); stream.flush(); os.fsync(stream.fileno())

def contains(value, digest):
    if isinstance(value,dict): return value.get('sha256') == digest or any(contains(v,digest) for v in value.values())
    if isinstance(value,list): return any(contains(v,digest) for v in value)
    return value == digest

def main():
    os.umask(0o077)
    gap_pin={'path':str(OLD/'A153-EVIDENCE-GAP-RESULT.json'),'sha256':'c278e25e4dc4fd428b1e6cb431f4795ee2480c3aaf334554abe957363b553c1c','bytes':25724}
    pre_pin={'path':str(OLD/'A153-RECEIPT-QUALIFICATION-PRECHECK.json'),'sha256':'d5a410b8fcd248c48a4b671bfd5f5fdc752dc7111b63280ab547d777f3c4c093','bytes':54135}
    gaps,gap_pin=read_pin(gap_pin); pre,pre_pin=read_pin(pre_pin)
    assert gaps['acceptedLedgerItemsStill'] == 11
    target = F/'a153-receipts'; target.mkdir(mode=0o700,exist_ok=True)
    assert not target.is_symlink() and target.resolve()==target
    assert {p.name for p in target.iterdir()} == {'ORDINAL-93.json'}
    put(F/'evidence/A153-SIX-PROJECTION-PLAN-R2.json',{'task':'A153_SIX_EXISTING_ACCEPTANCES_FORMAT_ONLY',
        'sourcePin':pin(Path(__file__)),'gapPin':gap_pin,'precheckPin':pre_pin,
        'ordinals':ORDINALS,'newBusinessRuns':0,'formalA153Runs':0,'ledgerChanges':0,
        'historicalFileChanges':0,'newWholeAcceptances':0,'sourceBinding':'Actual receiver in new DTO and proposed final entry; preserve actual launcher and complete historical source closure.',
        'stop':'Do not run formal A153; independent qualification and missing A119 UI/A220 acceptance remain required.'})
    outputs=[]
    for ordinal in ORDINALS:
        gap=next(x for x in gaps['items'] if x['ordinal']==ordinal)
        row=next(x for x in pre['items'] if x['ordinal']==ordinal)
        assert row['ledgerWholeAccepted'] is True and gap['noNewBusinessRunNeededForFormatGap'] is True
        raw,raw_pin=read_pin(gap['rawResultPin'])
        root,root_pin=read_pin(gap['rootAcceptancePin'])
        closure,closure_pin=read_pin(gap['actualSourceClosurePin'])
        review,review_pin=read_pin(gap['independentActualReviewPin'])
        assert root['wholeOrdinalAccepted'] is True and review.get('openP1',0)==review.get('openP2',0)==0
        receiver=pin(row['currentReceiverPin']['path']); launcher=pin(row['currentEntryPin']['path'])
        for actual,expected in [(receiver,row['currentReceiverPin']),(launcher,row['currentEntryPin'])]:
            assert actual['sha256']==expected['sha256'] and actual['size']==expected['bytes']
            assert contains(closure,actual['sha256'])
        outer_pin=None; outer=None
        if row.get('actualOuterPin'): outer,outer_pin=read_pin(row['actualOuterPin'])
        if ordinal==111:
            completed=root['createdAt']; basis='CUMULATIVE_ACCEPTANCE_COMPLETION_NOT_PROCESS_EXIT'; time_pin=root_pin
        elif ordinal==106:
            completed=datetime.datetime.fromtimestamp(raw['endedNs']/1e9,datetime.timezone.utc).isoformat()
            basis='ORIGINAL_MAVEN_FULL_ENDED_NS'; time_pin=raw_pin
        else:
            completed=datetime.datetime.fromtimestamp(outer['lifecycle']['endedNs']/1e9,datetime.timezone.utc).isoformat()
            basis='ORIGINAL_FULL_OUTER_ENDED_NS'; time_pin=outer_pin
        if ordinal!=111:
            expected=gap['completionProofCandidates'][0]['utc']
            assert datetime.datetime.fromisoformat(completed)==datetime.datetime.fromisoformat(expected)
        dto={'schema':'A224_PRE_A153_ACCEPTANCE_V1','ordinal':ordinal,'reviewer':'root',
            'accepted':True,'actualRuntimeExecuted':True,'rawEvidenceKind':'REAL_RUNTIME',
            'sourceSha256':receiver['sha256'],'completedAt':completed,
            'outcome':gap['outcomeRequired'],'businessAccepted':True,'rawResult':raw_pin,
            'actualReceiver':receiver,'actualLauncher':launcher,'actualSourceClosure':closure_pin,
            'rootAcceptance':root_pin,'independentActualReview':review_pin,
            'actualOuter':outer_pin,'completionTimeBasis':basis,'completionTimeEvidence':time_pin,
            'acceptedScope':gap['actualAcceptedScope'],'rawFlagsPreserved':row['rawRuntimeFlags'],
            'formatProjectionOnly':True,'newBusinessRuns':0,'priorQualification':gap_pin,
            'finalFreezeEntryMustEqual':receiver,'oldResultsRewritten':False}
        if ordinal==107:
            _,scope_pin=read_pin(gap['scopeApplicabilityPin'])
            approval={'path':'/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a126-20261019-1801/revision-r2/evidence/A126-APPROVAL.json','sha256':'496d8d241e99d8b2d28324619e7158013bd8045fe7c1591f0c123b82ddd6a334','size':1837}
            _,approval=read_pin(approval)
            dto.update(policyExceptionId='A126_F021_DEFERRED',excludedFeatureIds=['F021'],
                originalWholeAccepted=False,scopeApplicabilitySha256=scope_pin['sha256'],
                scopeApplicability=scope_pin,runtimeApprovalEntry='A126',runtimeApprovalReusedFromA112=False,
                runtimeApprovalEvidence=approval)
        if ordinal==111:
            dto.update(acceptanceMode='CUMULATIVE',singleRunFullPass=False,currentAssertionSites=22,
                currentAssertionCalls=72,adoptedHistoricalResetResponses=167,adoptedHistoricalProfileGuards=3,
                newResetRequests=0,newProfileGuardRuns=0,oldWholeA135Accepted=False,
                historicalProvenance='Original raw priorAdoption and root historical evidence remain immutable and are referenced through pinned originals.')
        if ordinal==112:
            dto.update(currentCases=9,originalTechnicalClauses=7,originalScriptPass=False,
                fullPass=False,originalCoverageComplete=False,originalWholeAccepted=False)
        output=target/('ORDINAL-'+str(ordinal)+'.json')
        if output.exists():
            assert ordinal==93 and json.loads(output.read_text())==dto
        else: put(output,dto)
        outputs.append({'ordinal':ordinal,'receipt':pin(output),'proposedFreezeEntry':{'ordinal':ordinal,**receiver},
            'proposedPriorExecution':{'ordinal':ordinal,'sourceSha256':receiver['sha256'],**pin(output)}})
    put(F/'evidence/A153-SIX-PROJECTION-RESULT.json',{'status':'FORMAT_PROJECTIONS_PREPARED_PENDING_QUALIFICATION',
        'sourcePin':pin(Path(__file__)),'outputs':outputs,'acceptedLedgerItems':11,
        'existingStandardReceipts':5,'newFormatProjections':6,'newBusinessRuns':0,
        'newWholeAcceptances':0,'formalA153Runs':0,'A153RunApproved':False,
        'requiredBeforeFormal':['Independently qualify these six DTOs','Bind entries and priorExecutions to the same source pins in final freeze','A119 UI whole acceptance','A220 original28 and recovery/cleanup whole acceptance']})
    print(json.dumps({'status':'SIX_FORMAT_PROJECTIONS_PREPARED','count':len(outputs),'formalA153Runs':0,'acceptedLedgerItems':11}))

if __name__=='__main__': main()
