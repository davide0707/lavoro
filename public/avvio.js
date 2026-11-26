'use strict';
// adattamento al telefono delle schermate lente e partenza

// le schermate che caricano i dati dopo (proposte, rotazione, riepilogo) si adattano al telefono appena sono pronte;
// per l'operatore aggiorno anche il numeretto degli avvisi nella barra in basso
let adattamentoInAttesa = false;
new MutationObserver(() => {
  if (adattamentoInAttesa) return;
  adattamentoInAttesa = true;
  requestAnimationFrame(() => {
    adattamentoInAttesa = false;
    if (document.body.classList.contains('operatore')) aggiornaContaAvvisi();
  });
}).observe(app(), { childList: true, subtree: true });
function aggiornaContaAvvisi() {
  const n = (stato.notifiche || []).length;
  const tasto = $('#nav-basso button[data-chiave="avvisi"]');
  if (!tasto || Number(tasto.querySelector('.conta')?.textContent || 0) === n) return;
  disegnaNavOperatore();
}

// ruotando il telefono o cambiando la larghezza della finestra cambia la forma delle schermate del coordinamento
let eraTelefono = mobile();
window.matchMedia('(max-width: 720px)').addEventListener('change', () => {
  if (eraTelefono === mobile()) return;
  eraTelefono = mobile();
  if (stato.csrf && stato.io?.ruolo === 'admin' && stato.io.mfa_ok) vistaAdmin();
});
// allargando la finestra il menu a pannello del tablet si chiude da solo
window.matchMedia('(min-width: 1024px)').addEventListener('change', (e) => { if (e.matches) chiudiMenu(); });

avvia();
