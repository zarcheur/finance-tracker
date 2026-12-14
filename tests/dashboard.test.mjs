import assert from "node:assert/strict";
import test from "node:test";
import {projectedBalance} from "../app/static/js/wallet-data.js";
import {amount, money, signed, axisAmount, maskAmounts} from "../app/static/js/format.js";

function project(current, allocated) {
  const wallet = {classification:"liquid", current, allocated, maintaining_centavos:100};
  const accounts = {
    totals:{available:Math.max(0, current - 100 - allocated)},
    items:[wallet, {...wallet, archived:true}, {...wallet, classification:"restricted"}],
  };
  return projectedBalance(accounts, [{remaining:500}, {remaining:0}, {remaining:100, cancelled:true}]);
}

test("Allocation alone does not change projected spendable funds", () => {
  for (const held of [0, 300, 500]) assert.equal(project(1000, held), 400);
});

test("Reserves below the maintaining balance cannot fund an obligation", () => {
  assert.equal(project(350, 400), -250);
  assert.equal(project(0, 300), -500);
});

test("Mask money in summaries, transaction rows and chart labels", () => {
  maskAmounts(true);
  assert.equal(money({type:"expense", amount_centavos:100}), "••••");
  for (const format of [amount, signed, axisAmount]) assert.equal(format(-500), "••••");
  maskAmounts(false);
  assert.match(amount(12345), /123\.45/);
});
