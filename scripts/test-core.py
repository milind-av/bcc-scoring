#!/usr/bin/env python3
"""Run the same XCTest cases with Command Line Tools when Xcode/XCTest isn't installed."""
import os, re, subprocess, tempfile
from pathlib import Path
root = Path(__file__).resolve().parent.parent
source_path = root / 'Tests/BoundaryCoreTests/ScoringTests.swift'
source = source_path.read_text().replace('import XCTest', 'import Foundation').replace('@testable import BoundaryCore', '')
source = source.replace('#filePath', '"' + str(source_path) + '"')
shim = r'''
var failures = 0
class XCTestCase {}
struct TestFailure: Error {}
func fail(_ message: String, _ file: StaticString, _ line: UInt) { failures += 1; print("FAIL \(file):\(line): \(message)") }
func XCTAssertTrue(_ value: @autoclosure () throws -> Bool, file: StaticString = #filePath, line: UInt = #line) { do { if try !value() { fail("Expected true", file, line) } } catch { fail("\(error)", file, line) } }
func XCTAssertFalse(_ value: @autoclosure () throws -> Bool, file: StaticString = #filePath, line: UInt = #line) { do { if try value() { fail("Expected false", file, line) } } catch { fail("\(error)", file, line) } }
func XCTAssertNil<T>(_ value: @autoclosure () throws -> T?, file: StaticString = #filePath, line: UInt = #line) { do { if try value() != nil { fail("Expected nil", file, line) } } catch { fail("\(error)", file, line) } }
func XCTAssertEqual<T: Equatable>(_ a: @autoclosure () throws -> T, _ b: @autoclosure () throws -> T, file: StaticString = #filePath, line: UInt = #line) { do { let x = try a(), y = try b(); if x != y { fail("\(x) != \(y)", file, line) } } catch { fail("\(error)", file, line) } }
func XCTAssertEqual(_ a: Double, _ b: Double, accuracy: Double, file: StaticString = #filePath, line: UInt = #line) { if abs(a-b) > accuracy { fail("\(a) != \(b) ±\(accuracy)", file, line) } }
func XCTAssertGreaterThan<T: Comparable>(_ a: T, _ b: T, file: StaticString = #filePath, line: UInt = #line) { if a <= b { fail("\(a) <= \(b)", file, line) } }
func XCTAssertLessThan<T: Comparable>(_ a: T, _ b: T, file: StaticString = #filePath, line: UInt = #line) { if a >= b { fail("\(a) >= \(b)", file, line) } }
func XCTAssertThrowsError<T>(_ value: @autoclosure () throws -> T, file: StaticString = #filePath, line: UInt = #line) { do { _ = try value(); fail("Expected error", file, line) } catch {} }
func XCTUnwrap<T>(_ value: T?, file: StaticString = #filePath, line: UInt = #line) throws -> T { guard let value else { fail("Unexpected nil", file, line); throw TestFailure() }; return value }
'''
methods = re.findall(r'func (test\w+)\(\)( throws)?', source)
runner = '\nlet suite = ScoringTests()\n'
for name, throwing in methods:
    runner += 'do { let before = failures; '
    runner += ('try ' if throwing else '') + 'suite.' + name + '(); if before == failures { print("PASS ' + name + '") } }'
    if throwing: runner += ' catch { fail("' + name + ': \\(error)", #filePath, #line) }'
    runner += '\n'
runner += f'print("{len(methods)} scoring/analytics cases, \\(failures) failures")\nexit(failures == 0 ? 0 : 1)\n'
with tempfile.TemporaryDirectory(prefix='bcc-core-tests-') as temp:
    main = Path(temp) / 'main.swift'; main.write_text('import Foundation\n' + shim + source + runner)
    env = dict(os.environ, CLANG_MODULE_CACHE_PATH='/tmp/bcc-module-cache')
    subprocess.run(['swiftc', '-module-cache-path', '/tmp/bcc-module-cache', '-o', temp+'/tests', *map(str, sorted((root/'Boundary/Core').glob('*.swift'))), str(main)], check=True, cwd=root, env=env)
    subprocess.run([temp+'/tests'], check=True, cwd=root)
