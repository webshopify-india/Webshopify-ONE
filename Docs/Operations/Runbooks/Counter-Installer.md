# The billing counter's installer

Status: Test build · Last updated: 2026-12-31 · Decision: ADR-030 · Task: WSO-053

## Make it (on the server)

```sh
pnpm nx build pos-desktop
pnpm --dir tools/counter-installer install --ignore-workspace --frozen-lockfile --ignore-scripts
node tools/counter-installer/build.mjs
```

The file is `dist/installer/Webshopify-One-Counter-<day>-test.exe`, about 100 MB. The build prints `contents <number>`; the job `Counter on Windows` prints the same number for the program it installed and tried. Compare them before handing a file on. Do not put the file into the repository or into a release at GitHub while the repository is public.

## Install it on a PC

1. Copy the file to a PC with Windows 10 or 11 (64 bit) and double-click it.
2. Windows says **"Windows protected your PC"**, because the file has no certificate yet. Choose **More info**, then **Run anyway**. Do this only with a file you got from us.
3. The counter opens by itself. Without a shop it has a hundred made-up goods: type `rice` or `soap`.
4. To join a shop: on `https://one.webshopify.in`, under **Billing counters**, add a counter; press **F11** at the counter and type the code within 15 minutes.
5. The printer is chosen with **F12**.

It is a test build: every receipt says that it is no bill.

## Update and remove

A newer file is installed the same way over the old one. The shop, the bills and an unfinished bill stay.

Remove it under Windows' "Installed apps". The bills stay in `%APPDATA%\Webshopify One Counter`; delete that folder by hand only when no bill waits for the cloud (the counter shows how many do).
