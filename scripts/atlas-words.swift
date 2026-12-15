import Foundation
import NaturalLanguage
guard let words=NLEmbedding.wordEmbedding(for:.english),words.dimension==300 else {exit(2)}
while let line=readLine(){
    autoreleasepool {
        guard let values=words.vector(for:line),let peak=values.map({abs($0)}).max(),peak>0 else {print("-");return}
        print(Data(values.map{UInt8(bitPattern:Int8(clamping:Int(($0/peak*127).rounded()))) }).base64EncodedString())
    }
    fflush(stdout)
}
