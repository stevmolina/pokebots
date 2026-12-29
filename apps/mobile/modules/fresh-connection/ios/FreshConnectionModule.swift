import ExpoModulesCore
import Foundation

private let bodyLimit = 1_048_576

private let requestQueue: OperationQueue = {
  let queue = OperationQueue()
  queue.name = "openbot.fresh-connection"
  queue.maxConcurrentOperationCount = 1
  return queue
}()

/// One account request on a new ephemeral session. The session is invalidated when the request ends,
/// so it never joins the shared pool that `expo/fetch` keeps for the app.
final class FreshCall: NSObject, URLSessionDataDelegate {
  private let promise: Promise
  private let done: () -> Void
  private var session: URLSession?
  private var buffer = Data()
  private var status = 0
  private var redirectStatus: Int?
  private var settled = false
  private var canceled = false
  private let lock = NSLock()

  init(promise: Promise, done: @escaping () -> Void) {
    self.promise = promise
    self.done = done
  }

  func start(session: URLSession, request: URLRequest) {
    self.session = session
    session.dataTask(with: request).resume()
  }

  func cancel() {
    lock.lock()
    if settled {
      lock.unlock()
      return
    }
    canceled = true
    lock.unlock()
    session?.invalidateAndCancel()
  }

  func urlSession(
    _ session: URLSession,
    dataTask: URLSessionDataTask,
    didReceive response: URLResponse,
    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
  ) {
    if let http = response as? HTTPURLResponse {
      lock.lock()
      status = http.statusCode
      lock.unlock()
    }
    completionHandler(.allow)
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    lock.lock()
    let room = bodyLimit - buffer.count
    if room > 0 { buffer.append(data.prefix(room)) }
    lock.unlock()
  }

  func urlSession(
    _ session: URLSession,
    task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest,
    completionHandler: @escaping (URLRequest?) -> Void
  ) {
    // Do not follow. A redirect would send the account header to another host.
    lock.lock()
    redirectStatus = response.statusCode
    lock.unlock()
    completionHandler(nil)
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    lock.lock()
    if settled {
      lock.unlock()
      return
    }
    settled = true
    let wasCanceled = canceled
    let redirect = redirectStatus
    let httpStatus = status
    let payload = buffer
    lock.unlock()
    if !wasCanceled { self.session?.finishTasksAndInvalidate() }
    self.session = nil
    done()
    DispatchQueue.main.async {
      if wasCanceled {
        self.promise.reject("ERR_CANCELED", "The request was canceled.")
        return
      }
      // Refusing the redirect often ends as a cancellation. The status is still the account answer.
      if let redirect {
        self.promise.resolve(["status": redirect, "body": ""])
        return
      }
      if error != nil || httpStatus == 0 {
        self.promise.reject("ERR_FRESH_CONNECTION", freshSentence(error))
        return
      }
      let text = String(data: payload, encoding: .utf8) ?? ""
      self.promise.resolve(["status": httpStatus, "body": text])
    }
  }
}

/// Fixed sentences only. A system error can include the address, a header or a body.
private func freshSentence(_ error: Error?) -> String {
  guard let code = (error as? URLError)?.code else { return "The account service could not be reached." }
  switch code {
  case .timedOut:
    return "The account service did not answer."
  case .cancelled:
    return "The request was canceled."
  default:
    return "The account service could not be reached."
  }
}

final class FreshCalls {
  private var calls: [String: FreshCall] = [:]
  private let lock = NSLock()

  func start(id: String, url: String, method: String, headers: [String: String], body: String?, promise: Promise) {
    guard
      let target = URL(string: url),
      let scheme = target.scheme?.lowercased(),
      scheme == "https" || scheme == "http",
      target.user == nil,
      target.password == nil
    else {
      promise.reject("ERR_FRESH_CONNECTION", "The account address is not usable.")
      return
    }
    let verb = method.uppercased()
    let letters = CharacterSet.uppercaseLetters
    guard verb.count <= 10, verb.unicodeScalars.allSatisfy({ letters.contains($0) }) else {
      promise.reject("ERR_FRESH_CONNECTION", "The account request could not be sent.")
      return
    }
    let config = URLSessionConfiguration.ephemeral
    config.requestCachePolicy = .reloadIgnoringLocalCacheData
    config.urlCache = nil
    config.httpShouldSetCookies = false
    config.httpCookieAcceptPolicy = .never
    config.httpCookieStorage = nil
    config.waitsForConnectivity = false
    config.timeoutIntervalForRequest = 20
    config.timeoutIntervalForResource = 20
    config.httpMaximumConnectionsPerHost = 1
    var request = URLRequest(url: target)
    request.httpMethod = verb
    request.httpShouldHandleCookies = false
    request.cachePolicy = .reloadIgnoringLocalCacheData
    for (key, value) in headers { request.setValue(value, forHTTPHeaderField: key) }
    if let body { request.httpBody = Data(body.utf8) }
    let call = FreshCall(promise: promise) { [weak self] in self?.remove(id) }
    let session = URLSession(configuration: config, delegate: call, delegateQueue: requestQueue)
    lock.lock()
    calls[id] = call
    lock.unlock()
    call.start(session: session, request: request)
  }

  func cancel(_ id: String) {
    lock.lock()
    let call = calls[id]
    lock.unlock()
    call?.cancel()
  }

  func cancelAll() {
    lock.lock()
    let all = Array(calls.values)
    lock.unlock()
    for call in all { call.cancel() }
  }

  private func remove(_ id: String) {
    lock.lock()
    calls.removeValue(forKey: id)
    lock.unlock()
  }
}

public class FreshConnectionModule: Module {
  private let calls = FreshCalls()

  public func definition() -> ModuleDefinition {
    Name("OpenBotFreshConnection")

    AsyncFunction("request") {
      (id: String, url: String, method: String, headers: [String: String], body: String?, promise: Promise) in
      self.calls.start(id: id, url: url, method: method, headers: headers, body: body, promise: promise)
    }

    Function("cancel") { (id: String) in
      self.calls.cancel(id)
    }

    OnDestroy {
      self.calls.cancelAll()
    }
  }
}
