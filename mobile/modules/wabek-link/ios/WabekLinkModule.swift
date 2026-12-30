import ExpoModulesCore
import ExpoNotifications

public class WabekLinkModule: Module {
  public func definition() -> ModuleDefinition {
    Name("WabekLink")
    Function("setSession") { (json: String) in
      LinkStore.save(json)
      WatchLink.shared.push()
    }
    Function("clearSession") {
      LinkStore.clear()
      WatchLink.shared.push()
    }
  }
}

public class WabekLinkAppDelegate: ExpoAppDelegateSubscriber {
  public func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    WatchLink.shared.start()
    NotificationCenterManager.shared.addDelegate(ReplyHandler.shared)
    return true
  }
}
