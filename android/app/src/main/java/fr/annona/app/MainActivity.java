package fr.annona.app;

import android.webkit.CookieManager;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    /**
     * MOBILE-1 : la vue web n'écrit ses cookies sur le téléphone que toutes les 30 s environ. Écrits dès que
     * l'application passe en arrière-plan, sinon la fermer juste après la connexion perd la session.
     */
    @Override
    public void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
    }
}
