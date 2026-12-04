#!/usr/bin/env python3
"""Build, sign, install and launch BCC on a connected physical iPhone.
Uses Xcode automatic development signing; does not enroll or purchase membership.
Device identifiers stay under the git-ignored .local directory.
"""
import argparse
import datetime
import json
import os
from pathlib import Path
import plistlib
import re
import subprocess
import sys
import tempfile
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
LOCAL = ROOT / '.local'

def run(args, **kwargs):
    return subprocess.run(args, check=True, cwd=ROOT, **kwargs)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--team-id', help='Apple development team ID if more than one is available')
    parser.add_argument('--device', help='Connected physical iPhone identifier/UDID if more than one is available')
    args = parser.parse_args()
    LOCAL.mkdir(mode=0o700, exist_ok=True)
    listing = LOCAL / 'connected-devices.json'
    run(['xcrun', 'devicectl', 'list', 'devices', '--json-output', str(listing)], stdout=subprocess.DEVNULL)
    os.chmod(listing, 0o600)
    devices = json.loads(listing.read_text()).get('result', {}).get('devices', [])
    devices = [d for d in devices
               if d.get('hardwareProperties', {}).get('deviceType') == 'iPhone'
               and d.get('hardwareProperties', {}).get('reality') != 'simulated'
               and d.get('connectionProperties', {}).get('tunnelState') == 'connected']
    if args.device:
        devices = [d for d in devices if args.device in [d.get('identifier'), d.get('hardwareProperties', {}).get('udid')]]
    if not devices:
        print('No connected physical iPhone found. Connect by USB, unlock it, and tap Trust on the phone. Simulator devices are excluded.')
        return 2
    if len(devices) != 1:
        print('More than one physical iPhone is connected. Disconnect the others or specify --device.')
        return 2
    device = devices[0]
    team = args.team_id
    if not team:
        certs = subprocess.check_output(['security', 'find-certificate', '-a', '-c', 'Apple Development', '-p'], text=True)
        teams = set()
        for cert in re.findall(r'-----BEGIN CERTIFICATE-----.*?-----END CERTIFICATE-----', certs, re.S):
            with tempfile.NamedTemporaryFile(mode='w', suffix='.pem') as file:
                file.write(cert); file.flush()
                subject = subprocess.check_output(['openssl', 'x509', '-in', file.name, '-noout', '-subject', '-nameopt', 'RFC2253'], text=True)
                match = re.search(r'(?:^|,)OU=([A-Z0-9]{10})(?:,|$)', subject)
                if match: teams.add(match.group(1))
        if len(teams) != 1:
            print('Sign into your Apple account in Xcode → Settings → Accounts, choose your Personal Team, or supply --team-id.')
            return 2
        team = teams.pop()
    if not re.fullmatch(r'[A-Z0-9]{10}', team):
        raise ValueError('Expected a 10-character Apple development team ID.')
    config = {'deviceIdentifier': device['identifier'], 'destinationID': device['hardwareProperties']['udid'], 'teamID': team}
    config_path = LOCAL / 'device-install.json'
    config_path.write_text(json.dumps(config, indent=2) + '\n'); os.chmod(config_path, 0o600)
    build_directory = Path(tempfile.gettempdir()) / 'bcc-device-build'
    log = LOCAL / 'device-build.log'
    print('Building for the connected physical iPhone using automatic development signing…', flush=True)
    with log.open('w') as output:
        os.chmod(log, 0o600)
        result = subprocess.run(['xcodebuild', '-project', 'BCCScoring.xcodeproj', '-scheme', 'BCCScoring',
            '-configuration', 'Debug', '-sdk', 'iphoneos', '-destination', 'platform=iOS,id=' + config['destinationID'],
            '-derivedDataPath', str(build_directory), '-clonedSourcePackagesDirPath', str(Path(tempfile.gettempdir()) / 'bcc-packages'), '-allowProvisioningUpdates', '-allowProvisioningDeviceRegistration',
            'DEVELOPMENT_TEAM=' + team, 'build'], cwd=ROOT, stdout=output, stderr=subprocess.STDOUT)
    if result.returncode:
        print('Device build needs attention. Read .local/device-build.log. Xcode may require your Apple account sign-in or an available Personal Team.')
        return result.returncode
    app = build_directory / 'Build/Products/Debug-iphoneos/BCCScoring.app'
    if not app.exists():
        raise RuntimeError('No physical-device app was produced. Refusing to install a simulator build.')
    run(['xcrun', 'devicectl', 'device', 'install', 'app', '--device', config['deviceIdentifier'], str(app)])
    run(['xcrun', 'devicectl', 'device', 'process', 'launch', '--device', config['deviceIdentifier'], 'club.bcc.scoring'])
    profile = app / 'embedded.mobileprovision'
    if profile.exists():
        data = plistlib.loads(subprocess.check_output(['security', 'cms', '-D', '-i', str(profile)]))
        expiry = data.get('ExpirationDate')
        if expiry:
            expiry = expiry.replace(tzinfo=datetime.timezone.utc).astimezone(ZoneInfo('America/Chicago'))
            print('Signing profile expires:', expiry.strftime('%B %d, %Y at %I:%M %p %Z'))
    print('BCC Scoring APP is installed and launched. Open Club → Sign in with Google, or connect with your personal access key.')
    print('For a free Personal Team, run this command again before signing expires. Reinstall over the existing app to retain its local data.')
    return 0

if __name__ == '__main__':
    try:
        sys.exit(main())
    except subprocess.CalledProcessError as error:
        print('Device operation failed. Check the phone for Trust / Developer Mode prompts and try again.', file=sys.stderr)
        sys.exit(error.returncode)
