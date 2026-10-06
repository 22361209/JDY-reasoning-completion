import urllib.request,json,subprocess,pathlib,datetime
rows=[]
for url in ['http://127.0.0.1:8080/actuator/health','http://127.0.0.1:8080/api/system/health','http://127.0.0.1:5173/api/system/health','http://127.0.0.1:5173/']:
 with urllib.request.urlopen(url,timeout=5) as response:
  data=response.read();item={'url':url,'httpStatus':response.status,'bytes':len(data)}
  assert response.status==200
  if '/api/system/health' in url:
   health=json.loads(data);item.update({k:health.get(k) for k in ['status','service','devBuildFingerprint']})
   assert health['status']=='UP' and health['service']=='jdy-erp'
   assert health['devBuildFingerprint']=='2daf7c07f7c6369039e1614f705a03b85b76667a672bd720d238b60ac535c726'
  rows.append(item)
listeners=[]
for port,pid in [(8080,'8707'),(5173,'9005')]:
 current=subprocess.check_output(['lsof','-tiTCP:'+str(port),'-sTCP:LISTEN'],text=True).split()
 assert current==[pid]
 cwd=subprocess.check_output(['lsof','-a','-p',pid,'-d','cwd','-Fn'],text=True).splitlines()
 directories=[s[1:] for s in cwd if s.startswith('n')]
 assert directories==['/Users/linzhenyue/Projects/JDY 推理补完/'+('backend' if port==8080 else 'frontend')]
 listeners.append({'port':port,'pid':pid,'cwd':directories[0]})
r={'ok':True,'checkedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'http':rows,'listeners':listeners,'applicationRestarted':False}
with pathlib.Path('/tmp/a220-r10-runtime-final.json').open('x') as stream:json.dump(r,stream,ensure_ascii=False,indent=2);stream.write('\n')
print(json.dumps({'ok':True,'statuses':[x['httpStatus'] for x in rows],'pids':[x['pid'] for x in listeners]}))
