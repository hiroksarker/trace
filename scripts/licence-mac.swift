// Keeps the key that signs Trace's licences inside this Mac's Secure Enclave. Run by scripts/licence.mjs, not by hand.
//   swift licence-mac.swift create        prints what to keep and the public key, a line each, in base64
//   swift licence-mac.swift sign HANDLE   signs what it reads and prints the signature, in base64
// The chip never gives the key out. What is kept is a handle that only this Mac's chip can use, and each
// signature asks for Touch ID or the Mac's password.
import CryptoKit
import Foundation
import LocalAuthentication
import Security

func fail(_ text: String) -> Never {
  FileHandle.standardError.write((text + "\n").data(using: .utf8)!)
  exit(1)
}

let args = CommandLine.arguments.dropFirst()
guard SecureEnclave.isAvailable else { fail("This Mac has no Secure Enclave.") }
do {
  if args.first == "create" {
    var problem: Unmanaged<CFError>?
    guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, [.privateKeyUsage, .userPresence], &problem) else {
      fail("The key could not be protected: \(problem!.takeRetainedValue())")
    }
    let key = try SecureEnclave.P256.Signing.PrivateKey(accessControl: access)
    print(key.dataRepresentation.base64EncodedString())
    print(key.publicKey.derRepresentation.base64EncodedString())
  } else if args.first == "sign", let text = args.dropFirst().first, let handle = Data(base64Encoded: text) {
    let context = LAContext()
    context.localizedReason = "make a Trace licence"
    let key = try SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: handle, authenticationContext: context)
    print(try key.signature(for: FileHandle.standardInput.readDataToEndOfFile()).rawRepresentation.base64EncodedString())
  } else {
    fail("Usage: create | sign HANDLE")
  }
} catch {
  fail("The Secure Enclave refused: \(error.localizedDescription)")
}
