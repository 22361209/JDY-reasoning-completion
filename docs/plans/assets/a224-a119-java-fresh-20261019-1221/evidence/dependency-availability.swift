import Foundation
import Darwin
let expected = ["/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-runtime-bindings-completion-20261014-01/assembly119105136/java/repository/com/tngtech/archunit/archunit/1.4.2/archunit-1.4.2.jar", "/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-runtime-bindings-completion-20261014-01/assembly119105136/java/repository/org/hibernate/validator/hibernate-validator/8.0.3.Final/hibernate-validator-8.0.3.Final.jar"]
var rows: [[String: Any]] = []
for (index, path) in expected.enumerated() {
    let url = URL(fileURLWithPath: path)
    let targeted = FileManager.default.isUbiquitousItem(at: url)
    var row: [String: Any] = ["index": index, "targetedForICloud": targeted, "downloadRequestIssued": false, "downloadRequestReturned": false]
    if targeted {
        row["downloadRequestIssued"] = true
        do {
            try FileManager.default.startDownloadingUbiquitousItem(at: url)
            row["downloadRequestReturned"] = true
        } catch {
            let e = error as NSError
            row["errorCode"] = e.code
            row["errorDomainClass"] = e.domain == NSCocoaErrorDomain ? "COCOA" : (e.domain == NSPOSIXErrorDomain ? "POSIX" : "OTHER")
        }
    }
    rows.append(row)
}
let data = try JSONSerialization.data(withJSONObject: ["schemaVersion":1, "operation":"FIXED_TWO_PUBLIC_JAR_DOWNLOAD_REQUEST", "rows":rows], options:[.sortedKeys])
FileHandle.standardOutput.write(data)
FileHandle.standardOutput.write(Data([10]))
