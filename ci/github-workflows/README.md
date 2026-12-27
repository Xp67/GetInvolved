# Workflow dei gusci, in attesa di `.github/workflows/`

`mobile-android.yml` (App Android, guida ELEFIX §26.10) e `desktop-windows.yml` (app per
Windows, §31.6) li lancia ELEFIX dalla pagina dell'istanza ("Build APK", "Build
installer"), mai a mano. Devono stare in `.github/workflows/`: sono qui solo perché il
branch è stato pubblicato con un token senza lo scope `workflow`.

Per attivarli, in **un solo commit** (§26.8: la capability entra col guscio):

```
git mv ci/github-workflows/mobile-android.yml ci/github-workflows/desktop-windows.yml .github/workflows/
# elefix.yaml, sotto capabilities: - push  e  - desktop
gh auth refresh -h github.com -s workflow    # token che può scrivere i workflow
git push
```

`backend/backend/tests_elefix_requisiti.py` fallisce se `push`/`desktop` sono dichiarate
senza il workflow in `.github/workflows/`.
