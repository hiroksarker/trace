// A small made-up pizza shop for browser runs to test against (smoke.sh and the demo).
// Sign in as ann@example.com / pizza123, add a pizza, pay. The coupon box always says
// "Coupon not found", so a case that expects SAVE10 to work fails the way a real bug would. The menu links to
// an offers page that isn't there, for an explorer to find. /kitchen is only for who is signed in: orders in
// rows, a price list to import and a pop-up that asks. /welcome is the front page, with more parts to look at:
// pizzas, shops, a table to book and a footer. /logins says how often someone signed in. Its API takes orders with the key "slice-key".
import { createServer } from 'node:http';

const port = Number(process.env.PORT ?? 4050);

const page = (title, body) => `<!doctype html><html><head><meta charset="utf-8"><title>${title} - Slice</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 0; background: #fff7ed; color: #1c1917; }
  header { background: #c2410c; color: #fff; padding: 14px 28px; display: flex; gap: 20px; align-items: center; }
  header b { font-size: 20px; } header a { color: #fff; } header .sp { flex: 1; }
  main { max-width: 760px; margin: 32px auto; background: #fff; border-radius: 14px; padding: 28px 32px; box-shadow: 0 1px 3px #0002; }
  label { display: block; margin: 14px 0 4px; font-weight: 600; } input { padding: 9px 10px; width: 280px; border: 1px solid #d6d3d1; border-radius: 8px; }
  button { margin-top: 16px; background: #c2410c; color: #fff; border: 0; border-radius: 8px; padding: 10px 18px; font-weight: 600; cursor: pointer; }
  .pizza { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #f5f5f4; padding: 12px 0; }
  .pizza button { margin: 0; } .err { color: #b91c1c; font-weight: 600; } .ok { color: #15803d; font-weight: 700; font-size: 20px; }
</style></head><body><header><b>Slice</b><a href="/menu">Menu</a><span class="sp"></span><a href="/cart" id="cart">Cart</a></header><main>${body}</main>
<script>
  const n = Number(localStorage.getItem('cart') || 0);
  document.getElementById('cart').textContent = 'Cart (' + n + ')';
  for (const b of document.querySelectorAll('[data-add]')) b.onclick = () => { localStorage.setItem('cart', String(n + 1)); location.reload(); };
</script></body></html>`;

const LOGIN = page('Sign in', `<h1>Sign in</h1>
<form method="post" action="/login">
  <label for="email">Email</label><input id="email" name="email" autocomplete="off">
  <label for="password">Password</label><input id="password" name="password" type="password">
  <button>Sign in</button>
</form>`);

const MENU = (who) => page('Menu', `${who ? `<p>Welcome back, ${who}</p>` : ''}<h1>Menu</h1>
<div class="pizza"><span>Margherita <small>$12.50</small></span><button data-add>Add Margherita</button></div>
<div class="pizza"><span>Pepperoni <small>$14.00</small></span><button data-add>Add Pepperoni</button></div>
<p><a href="/offers">Today's offers</a></p>`);

const CART = page('Cart', `<h1>Your cart</h1><p id="total"></p>
<label for="coupon">Coupon</label><input id="coupon"> <button id="apply" type="button">Apply</button><p id="msg"></p>
<form method="post" action="/order"><button>Place order</button></form>
<script>
  document.getElementById('total').textContent = 'Total: $' + (Number(localStorage.getItem('cart') || 0) * 12.5).toFixed(2);
  document.getElementById('apply').onclick = () => { const m = document.getElementById('msg'); m.className = 'err'; m.textContent = 'Coupon not found'; };
</script>`);

const KITCHEN = page('Kitchen', `<style>table { width: 100%; border-collapse: collapse; } td, th { text-align: left; padding: 10px 6px; border-bottom: 1px solid #f5f5f4; } td button { margin: 0; }
  .wide { display: block; } .small { display: none; } @media (max-width: 600px) { .wide { display: none; } .small { display: block; } header .sp { display: none; } main { margin: 12px; padding: 18px; } }</style>
<h1>Kitchen</h1><p class="wide">All orders today</p><p class="small">Tap an order to open it</p>
<table><tr><th>For</th><th>Order</th><th></th></tr>
${[['Mia', 'Margherita'], ['Noor', 'Pepperoni'], ['Theo', 'Margherita']].map(([who, what]) => `<tr><td>${who}</td><td>${what}</td><td><button data-ready="${who}">Mark ready</button></td></tr>`).join('')}</table>
<p id="said" class="ok"></p>
<h2>Price list</h2><input id="prices" type="file" accept=".csv" hidden><button id="import" type="button">Import prices</button> <button id="clear" type="button">Clear all orders</button>
<script>
  const say = (t) => { document.getElementById('said').textContent = t; };
  for (const b of document.querySelectorAll('[data-ready]')) b.onclick = () => { b.closest('tr').remove(); say(b.dataset.ready + "'s order is ready"); };
  const file = document.getElementById('prices');
  document.getElementById('import').onclick = () => file.click();
  file.onchange = async () => say((await file.files[0].text()).trim().split('\\n').length - 1 + ' prices imported from ' + file.files[0].name);
  document.getElementById('clear').onclick = () => { if (confirm('Clear all orders?')) { document.querySelectorAll('[data-ready]').forEach((b) => b.closest('tr').remove()); say('No orders waiting'); } };
</script>`);

/** The front of the shop: pages with several parts each. */
const front = (title, body) => page(title, `<style>
  main { max-width: 1040px; padding: 0; overflow: hidden; } main > section, main > footer { padding: 26px 36px; } main h1 { font-size: 34px; margin: 0 0 8px; } h2 { margin: 0 0 14px; }
  .hero { background: linear-gradient(120deg, #7c2d12, #ea580c); color: #fff; } .hero a { display: inline-block; margin-top: 14px; background: #fff; color: #7c2d12; padding: 10px 18px; border-radius: 8px; font-weight: 600; text-decoration: none; }
  .cards { display: grid; grid-template-columns: repeat(3, 1fr); gap: 18px; } .card { border: 1px solid #e7e5e4; border-radius: 12px; overflow: hidden; color: inherit; text-decoration: none; }
  .card i { display: block; height: 110px; } .card b, .card small { display: block; padding: 10px 14px 0; } .card small { padding: 2px 14px 14px; color: #57534e; }
  table { width: 100%; border-collapse: collapse; } td, th { text-align: left; padding: 11px 8px; border-bottom: 1px solid #e7e5e4; } td button { margin: 0; }
  .two { display: grid; grid-template-columns: 1fr 1fr; gap: 0 26px; } .two input, .two select { box-sizing: border-box; width: 100%; padding: 9px 10px; border: 1px solid #d6d3d1; border-radius: 8px; background: #fff; }
  main > footer { background: #292524; color: #e7e5e4; display: flex; gap: 22px; align-items: center; } main > footer a { color: #fff; }
</style>${body}<footer><b>Slice</b><a href="/shops">Our shops</a><a href="/book">Book a table</a><a href="/login">Staff sign in</a></footer>`);
const PIZZAS = [['Margherita', '$12.50', '#facc15', 'Tomato, mozzarella, basil'], ['Pepperoni', '$14.00', '#dc2626', 'Pepperoni, mozzarella, oregano'], ['Garden', '$13.00', '#16a34a', 'Peppers, olives, red onion']];
const FRONT = {
  '/welcome': front('Welcome', `<section class="hero"><h1>Pizza, the slow way</h1><p>Dough that rests for two days, baked in four minutes.</p><a href="/menu">Order now</a></section>
<section><h2>Favourites</h2><div class="cards">${PIZZAS.map(([name, price, colour], i) => `<a class="card" href="/pizza/${i + 1}"><i style="background: radial-gradient(circle, ${colour}, #fed7aa)"></i><b>${name}</b><small>${price}</small></a>`).join('')}</div></section>
<section><h2>Opening hours</h2><p>Every day from 11:00 to 23:00. The kitchen closes at 22:30.</p></section>`),
  '/shops': front('Our shops', `<section><h1>Our shops</h1><label for="town">Town</label><select id="town"><option>All towns</option><option>Riverside</option><option>Hillview</option></select></section>
<section><table><thead><tr><th>Shop</th><th>Town</th><th>Seats</th><th></th></tr></thead><tbody>${[['Old Mill', 'Riverside', 40], ['Station', 'Riverside', 24], ['Garden House', 'Hillview', 60]].map(([shop, town, seats]) => `<tr><td>${shop}</td><td>${town}</td><td>${seats}</td><td><button>Directions to ${shop}</button></td></tr>`).join('')}</tbody></table></section>`),
  '/book': front('Book a table', `<section><h1>Book a table</h1><form method="post" action="/book"><div class="two">
<p><label for="name">Your name</label><input id="name" required></p><p><label for="mail">Email</label><input id="mail" type="email" required></p>
<p><label for="day">Day</label><input id="day" type="date" required></p><p><label for="people">People</label><input id="people" type="number" min="1" max="12" value="2"></p>
<p><label for="where">Shop</label><select id="where"><option>Choose a shop</option><option>Old Mill</option><option>Station</option></select></p></div><button>Book the table</button></form></section>`),
  ...Object.fromEntries(PIZZAS.map(([name, price, colour, on], i) => [`/pizza/${i + 1}`, front(name, `<section class="hero" style="background: linear-gradient(120deg, #44403c, ${colour})"><h1>${name}</h1><p>${on}. ${price}</p></section>
<section><h2>Make it yours</h2><label for="size">Size</label><select id="size"><option>Medium</option><option>Large</option></select><br><button data-add>Add to cart</button></section>`)])),
};
const BOOKED = front('Booked', '<section><h1>See you soon</h1><p class="ok">Your table is booked</p></section>');
let logins = 0;

const DONE = page('Order placed', `<p class="ok">Order placed</p><p>Your pizza is on its way.</p><script>localStorage.removeItem('cart')</script>`);

/** POST /restyle gives the cart its new look, and back, for tests that compare pictures. */
let restyled = false;
const cart = () => (restyled ? CART.replace('<button>Place order</button>', '<button style="background:#15803d">Pay now</button>').replace('</h1>', '</h1><p class="ok">Free delivery today</p>') : CART);

/** POST /break makes placing an order fail on the server, and works again after a second one. */
let broken = false;
const SORRY = page('Error', '<h1>Something went wrong</h1><p>Your order was not placed.</p>');

const orders = new Map();
let nextOrder = 1;

/** /api/orders: make one, read it, take it away. */
function api(req, res, url) {
  const send = (code, body) => {
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(body === undefined ? '' : JSON.stringify(body));
  };
  if (req.headers.authorization !== 'Bearer slice-key') return send(401, { error: 'Send your key' });
  const id = Number(url.pathname.split('/')[3]);
  if (req.method === 'POST' && url.pathname === '/api/orders') {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      let order;
      try {
        order = JSON.parse(body);
      } catch {
        return send(400, { error: 'Not JSON' });
      }
      if (!order.pizza) return send(422, { error: 'Choose a pizza' });
      const made = { id: nextOrder++, status: 'placed', total: 12.5 * (order.quantity ?? 1), ...order };
      orders.set(made.id, made);
      send(201, made);
    });
    return;
  }
  if (!orders.has(id)) return send(404, { error: 'No such order' });
  if (req.method === 'DELETE') return orders.delete(id), send(204);
  send(200, orders.get(id));
}

createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  const html = (code, body) => {
    res.writeHead(code, { 'content-type': 'text/html; charset=utf-8' });
    res.end(body);
  };
  if (url.pathname.startsWith('/api/orders')) return api(req, res, url);
  if (req.method === 'POST' && url.pathname === '/login') {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const f = new URLSearchParams(body);
      if (f.get('email') === 'ann@example.com' && f.get('password') === 'pizza123') {
        logins++;
        res.writeHead(303, { location: '/menu?who=Ann', 'set-cookie': 'slice=ann; HttpOnly; Path=/' });
        return res.end();
      }
      html(401, LOGIN.replace('<form', '<p class="err">Wrong email or password</p><form'));
    });
    return;
  }
  if (req.method === 'POST' && url.pathname === '/order') return broken ? html(500, SORRY) : html(200, DONE);
  if (req.method === 'POST' && url.pathname === '/break') return (broken = !broken), html(200, page('Changed', ''));
  if (url.pathname === '/' || url.pathname === '/login') return html(200, LOGIN);
  if (url.pathname === '/kitchen') {
    if (/slice=ann/.test(req.headers.cookie ?? '')) return html(200, KITCHEN);
    res.writeHead(303, { location: '/login' });
    return res.end();
  }
  if (req.method === 'POST' && url.pathname === '/book') return html(200, BOOKED);
  if (FRONT[url.pathname]) return html(200, FRONT[url.pathname]);
  if (url.pathname === '/logins') return html(200, String(logins));
  if (url.pathname === '/menu') return html(200, MENU(url.searchParams.get('who')));
  if (url.pathname === '/cart') return html(200, cart());
  if (req.method === 'POST' && url.pathname === '/restyle') return (restyled = !restyled), html(200, page('Restyled', ''));
  html(404, page('Not found', '<h1>Not found</h1>'));
}).listen(port, () => console.log(`demo shop on :${port}`));
