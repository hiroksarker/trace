import { expect, test } from '@playwright/test';

test('the menu has pizzas', async ({ page }) => {
  await page.goto('/menu');
  await expect(page.getByText('Margherita', { exact: true })).toBeVisible();
});
