const TopLevel = require("./TopLevel");

const fs = require("fs");

const sample = process.argv[2];
const json = fs.readFileSync(sample).toString();

const raw = process.env.QUICKTYPE_RAW_TYPE === "any";
const value = TopLevel.toTopLevel(raw ? JSON.parse(json) : json);
const backToJson = TopLevel.topLevelToJson(value);

console.log(raw ? JSON.stringify(backToJson) : backToJson);
