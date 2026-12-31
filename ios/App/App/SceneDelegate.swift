import UIKit
import Capacitor

/// MOBILE-1 : le site commence sous l'heure et la batterie, sinon elles recouvrent l'en-tête de chaque écran.
/// Réglé ici et non dans `capacitor.config.ts` : Android décale déjà la page tout seul.
class AnnonaViewController: CAPBridgeViewController {
    override func instanceDescriptor() -> InstanceDescriptor {
        let descriptor = super.instanceDescriptor()
        var statusBar = descriptor.pluginConfigurations["StatusBar"] as? [AnyHashable: Any] ?? [:]
        statusBar["overlaysWebView"] = false
        statusBar["backgroundColor"] = "#FFFFFF"
        descriptor.pluginConfigurations["StatusBar"] = statusBar
        return descriptor
    }
}

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = AnnonaViewController()
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}
