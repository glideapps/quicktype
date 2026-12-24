//> using scala "3.3.7"
//> using dep "com.lihaoyi::upickle:4.4.1"
//> using options "-Xmax-inlines", "500000"

package quicktype

@main def main = {
  val json = scala.io.Source.fromFile("sample.json").getLines.mkString
  val parsed = OptionPickler.read[TopLevel](json)
  val jsonString = OptionPickler.writeJs(parsed)
  val arr: Array[Byte] = jsonString.toString.getBytes("UTF-8")
  System.out.write(arr, 0, arr.length)
}
