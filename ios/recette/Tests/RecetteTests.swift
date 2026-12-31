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

    private func tap(_ item: XCUIElement, _ label: String, _ seconds: TimeInterval = 40, scroll: Bool = false) {
        require(item, label, seconds)
        // En bas d'écran, la pastille de démo et la barre du livreur recouvrent les boutons : remonter la page avant d'appuyer.
        // « Livreur » est le dernier de la liste, juste au-dessus de « J'ai déjà un compte ».
        // Pas pour les boutons de la pastille ni des fenêtres, déjà en place.
        if scroll {
            for _ in 0..<8 where !item.isHittable || item.frame.midY > app.frame.height * 0.7 { app.swipeUp(velocity: .slow) }
            sleep(1) // défilement terminé, sinon l'appui tombe sur le bouton voisin
        }
        item.tap()
    }

    /// Ouvre l'application jusqu'à la connexion. Si « Pas de connexion » s'affiche, réessaie comme un utilisateur, et le dit.
    private func open() {
        app.launch()
        for _ in 0..<3 {
            if button("Se connecter").waitForExistence(timeout: 20) { return }
            let retry = button("Réessayer")
            if retry.exists {
                print("ouverture reprise : page Pas de connexion")
                capture("ouverture-reprise")
                retry.tap()
            }
        }
        require(button("Se connecter"), "page-de-connexion", 60)
    }

    /// Ouvre l'application sur le choix des espaces de la démo.
    private func openDemo() {
        open()
        capture("01-connexion")
        tap(element("Essayer la démo"), "essayer-la-demo")
        require(button("Client"), "choix-des-espaces")
        capture("02-choix-des-espaces")
    }

    func testClient() {
        openDemo()

        tap(button("Client"), "espace-client")
        require(element("Commander"), "client-commander", 90)
        sleep(3)
        capture("03-client")

        tap(button("Quitter"), "quitter-la-demo")
        require(button("Client"), "demo-rendue")
    }

    func testLivreurEtPlans() {
        openDemo()
        tap(button("Livreur"), "espace-livreur", scroll: true)
        require(element("Ma tournée"), "livreur-ma-tournee", 60)
        sleep(3)
        capture("05-livreur")

        let start = button("Démarrer la tournée")
        if start.exists { tap(start, "demarrer"); sleep(4) }
        let delivered = app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Marquer ' AND label ENDSWITH 'livré'")).firstMatch
        tap(delivered, "livre", scroll: true)
        require(button("Aller à l'arrêt suivant"), "arret-suivant")
        capture("06-livre")
        tap(button("Aller à l'arrêt suivant"), "aller-a-l-arret-suivant")
        require(element("Ouvrir dans Plans"), "menu-plans")
        capture("07-menu-navigation")
        tap(element("Ouvrir dans Plans"), "ouvrir-plans")
        let maps = XCUIApplication(bundleIdentifier: "com.apple.Maps")
        let opened = maps.wait(for: .runningForeground, timeout: 25)
        sleep(12) // le temps que Plans dessine l'itinéraire
        capture("08-plans")
        XCTAssertTrue(opened, "Plans ne s'est pas ouvert")

        app.activate()
        let close = button("Fermer")
        if close.waitForExistence(timeout: 5) { close.tap() }
        tap(button("Quitter"), "quitter-la-demo")
        require(button("Client"), "demo-rendue")
    }

    /// Fermée puis rouverte juste après la connexion, comme un utilisateur : l'écran d'accueil d'abord, puis la fermeture.
    /// `/login` reste affiché pendant une démo (VITRINE-2) ; la preuve est donc la démo retrouvée telle quelle :
    /// une démo neuve repartirait avec une livraison de moins.
    func testSessionGardee() {
        openDemo()
        tap(button("Livreur"), "espace-livreur", scroll: true)
        require(element("Ma tournée"), "livreur-ma-tournee", 60)
        let progress = app.webViews.staticTexts.matching(NSPredicate(format: "label MATCHES %@", "[0-9]+ / [0-9]+ livrés?")).firstMatch
        require(progress, "avancement")
        let before = progress.label
        tap(app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Marquer ' AND label ENDSWITH 'livré'")).firstMatch, "livre", scroll: true)
        require(button("Plus tard"), "livraison-enregistree")
        sleep(3)
        XCUIDevice.shared.press(.home)
        sleep(3)
        app.terminate()

        open()
        tap(element("Essayer la démo"), "essayer-la-demo")
        tap(button("Livreur"), "espace-livreur", scroll: true)
        require(progress, "avancement-rouvert", 60)
        sleep(2)
        capture("04-livreur-rouvert")
        print("avancement : \(before) puis \(progress.label)")
        XCTAssertNotEqual(progress.label, before, "démo neuve : la session a été perdue à la fermeture")
        tap(button("Quitter"), "quitter-la-demo")
        require(button("Client"), "demo-rendue")
    }

    /// Une page blanche a été vue une fois à l'ouverture : l'application doit s'afficher à chaque lancement.
    func testOuverturesRepetees() {
        for turn in 1...20 {
            let start = Date()
            open()
            print("ouverture \(turn) : \(Int(Date().timeIntervalSince(start))) s")
        }
    }

    func testGoogleOuvreSaPage() {
        open()
        tap(button("Continuer avec Google"), "google")
        // La page de Google s'affiche dans le navigateur du système, posé sur l'application.
        let page = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS[c] 'supabase' OR label CONTAINS[c] 'Forgot email' OR label CONTAINS[c] 'Adresse e-mail oubliée'")).firstMatch
        let shown = page.waitForExistence(timeout: 30)
        capture("09-google")
        XCTAssertTrue(shown, "page de Google absente")
    }
}
