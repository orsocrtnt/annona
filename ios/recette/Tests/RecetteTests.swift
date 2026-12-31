import XCTest

/// MOBILE-1 : parcours de l'application iPhone sur le site en ligne, par la démo publique (aucun identifiant).
final class RecetteTests: XCTestCase {
    private let app = XCUIApplication(bundleIdentifier: "fr.annona.app")

    override func setUp() { continueAfterFailure = false }

    private func capture(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    private func element(_ start: String) -> XCUIElement {
        app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", start)).firstMatch
    }

    private func button(_ start: String) -> XCUIElement {
        app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", start)).firstMatch
    }

    private func require(_ item: XCUIElement, _ label: String, _ seconds: TimeInterval = 40) {
        if !item.waitForExistence(timeout: seconds) {
            capture("echec-\(label)")
            XCTFail("introuvable : \(label)")
        }
    }

    private func tap(_ item: XCUIElement, _ label: String, _ seconds: TimeInterval = 40) {
        require(item, label, seconds)
        for _ in 0..<6 where !item.isHittable { app.swipeUp(velocity: .slow) }
        item.tap()
    }

    /// Ouvre l'application sur le choix des espaces ; rend d'abord la démo laissée par un essai précédent.
    private func openDemo() {
        app.launch()
        if button("Quitter").waitForExistence(timeout: 15) {
            tap(button("Quitter"), "quitter-la-demo")
            require(button("Client"), "demo-rendue")
            return
        }
        require(button("Se connecter"), "page-de-connexion", 60)
        capture("01-connexion")
        tap(element("Essayer la démo"), "essayer-la-demo")
        require(button("Client"), "choix-des-espaces")
        capture("02-choix-des-espaces")
    }

    func testClientSessionGardee() {
        openDemo()

        tap(button("Client"), "espace-client")
        require(element("Commander"), "client-commander", 90)
        sleep(3)
        capture("03-client")

        // Fermée puis rouverte juste après la connexion : la session doit être gardée. Comme un utilisateur :
        // on ne peut fermer une application iPhone qu'en la quittant de l'écran d'abord.
        XCUIDevice.shared.press(.home)
        sleep(3)
        app.terminate()
        app.launch()
        require(element("Commander"), "session-gardee", 60)
        sleep(2)
        capture("04-client-rouvert")

        tap(button("Quitter"), "quitter-la-demo")
        require(button("Client"), "demo-rendue")
    }

    func testLivreurEtPlans() {
        openDemo()
        tap(button("Livreur"), "espace-livreur")
        require(element("Ma tournée"), "livreur-ma-tournee", 60)
        sleep(3)
        capture("05-livreur")

        let start = button("Démarrer la tournée")
        if start.exists { tap(start, "demarrer"); sleep(4) }
        let delivered = app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Marquer ' AND label ENDSWITH 'livré'")).firstMatch
        tap(delivered, "livre")
        require(button("Aller à l'arrêt suivant"), "arret-suivant")
        capture("06-livre")
        tap(button("Aller à l'arrêt suivant"), "aller-a-l-arret-suivant")
        require(element("Ouvrir dans Plans"), "menu-plans")
        capture("07-menu-navigation")
        tap(element("Ouvrir dans Plans"), "ouvrir-plans")
        let maps = XCUIApplication(bundleIdentifier: "com.apple.Maps")
        let opened = maps.wait(for: .runningForeground, timeout: 25)
        capture("08-plans")
        XCTAssertTrue(opened, "Plans ne s'est pas ouvert")

        app.activate()
        let close = button("Fermer")
        if close.waitForExistence(timeout: 5) { close.tap() }
        tap(button("Quitter"), "quitter-la-demo")
        require(button("Client"), "demo-rendue")
    }

    func testGoogleOuvreSaPage() {
        app.launch()
        tap(button("Continuer avec Google"), "google", 60)
        // La page de Google s'affiche dans le navigateur du système, posé sur l'application.
        let page = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS[c] 'supabase' OR label CONTAINS[c] 'Forgot email' OR label CONTAINS[c] 'Adresse e-mail oubliée'")).firstMatch
        let shown = page.waitForExistence(timeout: 30)
        capture("09-google")
        XCTAssertTrue(shown, "page de Google absente")
    }
}
