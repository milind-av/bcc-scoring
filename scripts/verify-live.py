#!/usr/bin/env python3
"""Owner-run deployment smoke check. Never prints keys or uploads sample people/matches."""
import json, urllib.request, urllib.error
from pathlib import Path
root=Path(__file__).resolve().parent.parent
url='https://hcc-scoring.hcc-scoring-club.workers.dev/api'
key=json.loads((root/'.local/hcc-owner-credentials.json').read_text())['ownerKey']
def call(action,token=key,**kwargs):
    data=json.dumps(dict(action=action,key=token,**kwargs)).encode()
    req=urllib.request.Request(url,data=data,headers={'Content-Type':'application/json','User-Agent':'HCCScoring/1.0'})
    with urllib.request.urlopen(req,timeout=30) as response:return json.load(response)
response=call('state');assert response['ok'] and response['role']=='owner'
state=response['state'];assert isinstance(state['revision'],int)
assert call('state',token='invalid')['code']=='UNAUTHORIZED'
issued=call('createKey',label='Deployment verification (revoked after check)',role='player');assert issued['ok']
try:
    viewer=call('state',token=issued['key']);assert viewer['role']=='player';assert all(not p['phone'] for p in viewer['state']['players'])
    assert call('save',token=issued['key'],state=viewer['state'],expectedRevision=state['revision'])['code']=='FORBIDDEN'
finally:
    keys=call('keys')['keys'];target=next(k for k in keys if k['label']=='Deployment verification (revoked after check)')
    assert call('revokeKey',keyID=target['id'])['ok']
assert call('state',token=issued['key'])['code']=='UNAUTHORIZED'
# Exercise persistence using the unchanged current club data; no synthetic players or matches.
saved=call('save',state=state,expectedRevision=state['revision']);assert saved['ok']
assert call('save',state=state,expectedRevision=state['revision'])['code']=='CONFLICT'
with urllib.request.urlopen(urllib.request.Request(url.removesuffix('/api'),headers={'User-Agent':'HCCScoring/1.0'}),timeout=30) as response:
    assert 'noindex' in response.headers['X-Robots-Tag'];assert 'no-referrer'==response.headers['Referrer-Policy']
    assert 'Open the match link shared by your club' in response.read().decode()
print('LIVE CHECK PASSED: owner access, per-person player key, role restrictions, revocation, persistence, stale-write rejection, privacy headers.')
print('No sample players or matches were uploaded.')
