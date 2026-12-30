#!/usr/bin/env bash
# Makes small git projects to try "Tests in your code" and "Test plan from code" with: two with tests of their own for
# the made-up shop (scripts/demo-shop.mjs on :4050), and a web app, slice-web, that `npm run dev` starts on :4080:
#   scripts/demo-code.sh ~/trace-demo-code
#   ... node apps/runner/dist/main.js --projects ~/trace-demo-code
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
to=${1:?say where to make them, such as ~/trace-demo-code}
if [ -e "$to" ]; then echo "$to is already there" >&2; exit 1; fi
mkdir -p "$to/shop-web/e2e" "$to/kitchen/src"
export PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1

cd "$to/shop-web"
echo '{"name":"shop-web","private":true,"devDependencies":{"@playwright/test":"1.66.1"}}' > package.json
cat > playwright.config.ts <<'EOF'
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  workers: 3,
  use: {
    baseURL: process.env.SHOP_SITE ?? 'http://localhost:4050',
    launchOptions: { executablePath: process.env.CHROMIUM_PATH, slowMo: Number(process.env.SLOW ?? 0) },
  },
});
EOF
cat > e2e/cart.spec.ts <<'EOF'
import { expect, test } from '@playwright/test';

test.describe('Cart', () => {
  test('starts empty', async ({ page }) => {
    await page.goto('/cart');
    await expect(page.getByText('Total: $0.00')).toBeVisible();
  });

  test('a pizza can be ordered', async ({ page }) => {
    await page.goto('/menu');
    await page.getByRole('button', { name: 'Add Margherita' }).click();
    await page.getByRole('link', { name: 'Cart (1)' }).click();
    await page.getByRole('button', { name: 'Place order' }).click();
    await expect(page.getByText('Order placed')).toBeVisible();
  });

  test('a coupon lowers the total', async ({ page }) => {
    await page.goto('/cart');
    await page.getByLabel('Coupon').fill('SAVE10');
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect(page.getByText('Coupon applied')).toBeVisible({ timeout: 3000 });
  });
});
EOF
cat > e2e/account.spec.ts <<'EOF'
import { expect, test } from '@playwright/test';

test('signing in opens the menu', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill('ann@example.com');
  await page.getByLabel('Password').fill('pizza123');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Menu' })).toBeVisible();
});

test.skip('a forgotten password can be changed', async () => {});
EOF

cd "$to/kitchen"
echo '{"name":"kitchen","private":true,"type":"module","devDependencies":{"vitest":"^5.1.2"}}' > package.json
cat > src/prices.ts <<'EOF'
export const price = (pizza: number, count: number, percentOff = 0) => Math.round(pizza * count * (100 - percentOff)) / 100;
EOF
cat > src/prices.test.ts <<'EOF'
import { describe, expect, test } from 'vitest';
import { price } from './prices';

describe('Prices', () => {
  test('two pizzas cost twice as much', () => expect(price(12.5, 2)).toBe(25));
  test('a coupon takes 10% off', () => expect(price(12.5, 2, 10)).toBe(22.5));
  test('nothing costs nothing', () => expect(price(12.5, 0)).toBe(0));
});
EOF

cp -R "$here/demo-code" "$to/slice-web"

for p in shop-web kitchen slice-web; do
  cd "$to/$p"
  echo node_modules > .gitignore
  npm install --no-audit --no-fund --silent
  git init -q -b main
  git add -A
  git -c user.name=Ann -c user.email=ann@example.com commit -qm 'A small made-up project'
done
echo "Three git projects are in $to"
