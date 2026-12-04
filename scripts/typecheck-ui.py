#!/usr/bin/env python3
"""Best-effort macOS SDK type check; this does not replace an iOS build in Xcode."""
import subprocess, tempfile, re
from pathlib import Path
root=Path(__file__).resolve().parent.parent
with tempfile.TemporaryDirectory(prefix='bcc-ui-check-') as temp:
    files=[]
    for p in (root/'Boundary').rglob('*.swift'):
        s=p.read_text().replace('@State ', '@BCCState ')
        s=re.sub(r'\.(keyboardType|textInputAutocapitalization|textContentType|navigationBarTitleDisplayMode)\(\.\w+\)', '', s)
        s=re.sub(r'\.navigationBarHidden\((true|false)\)', '', s)
        s=s.replace('.topBarTrailing', '.primaryAction')

        dest=Path(temp)/p.name;dest.write_text(s);files.append(str(dest))
    shim=Path(temp)/'BCCCompat.swift'
    shim.write_text("""import SwiftUI
@propertyWrapper struct BCCState<Value>: DynamicProperty {
    final class Box { var value: Value; init(_ value: Value) { self.value = value } }
    let box: Box
    init(wrappedValue: Value) { box = Box(wrappedValue) }
    init() where Value: ExpressibleByNilLiteral { box = Box(nil) }
    var wrappedValue: Value { get { box.value } nonmutating set { box.value = newValue } }
    var projectedValue: Binding<Value> { Binding(get: { box.value }, set: { box.value = $0 }) }
}
""")
    files.append(str(shim))
    result=subprocess.run(['swiftc','-typecheck','-module-cache-path','/tmp/bcc-module-cache','-target','arm64-apple-macos14.0','-Xfrontend','-disable-availability-checking',*files],capture_output=True,text=True)
    print(result.stdout+result.stderr)
    raise SystemExit(result.returncode)
