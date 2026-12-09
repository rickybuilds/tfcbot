'use strict';

const red = new Set([1,3,5,7,9,12,14,16,18,19,21,23,25,27,30,32,34,36]);
const color = n => n === 0 ? 'green' : red.has(n) ? 'red' : 'black';
const bets = new Map();
const range = (start, count) => Array.from({length:count}, (_, i) => start+i);
const add = (key, label, numbers, returns, group) => bets.set(key, {key,label,numbers,returns,group});
const inside = (group, numbers) => add(
  numbers.join(':'), group+' '+numbers.join('–'), numbers, 36/numbers.length, group,
);

for (const n of range(0,37)) add(String(n),String(n),[n],36,'Number');
for (const n of [1,2,3]) inside('Split',[0,n]);
inside('Trio',[0,1,2]);
inside('Trio',[0,2,3]);
inside('First four',[0,1,2,3]);
for (const n of range(1,36)) {
  if (n%3) inside('Split',[n,n+1]);
  if (n<=33) inside('Split',[n,n+3]);
  if (n<=33 && n%3) inside('Corner',[n,n+1,n+3,n+4]);
  if (n%3===1) {
    inside('Street',range(n,3));
    if (n<=31) inside('Six line',range(n,6));
  }
}
for (const n of [1,2,3]) {
  add('dozen'+n, ['1st 12','2nd 12','3rd 12'][n-1],range(12*n-11,12),3,'Dozen');
  add('column'+n, '2 to 1 · '+n,range(0,12).map(i=>n+3*i),3,'Column');
}
add('low','1–18',range(1,18),2,'Outside');
add('even','Even',range(1,36).filter(n=>!(n%2)),2,'Outside');
add('red','Red',range(1,36).filter(n=>red.has(n)),2,'Outside');
add('black','Black',range(1,36).filter(n=>!red.has(n)),2,'Outside');
add('odd','Odd',range(1,36).filter(n=>n%2),2,'Outside');
add('high','19–36',range(19,18),2,'Outside');

module.exports = {bets,color};
